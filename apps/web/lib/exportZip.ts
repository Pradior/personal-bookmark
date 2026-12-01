/**
 * 导出：把库里的东西变成一堆能离开这个应用的文件
 *
 * 这是"自托管"的核心承诺（SPEC §1 数据主权）：**数据不能被锁在应用里**。
 * 所以导出不用自定义格式，只产出三种任何工具都能读的东西：
 *
 *   1. items/<日期>-<标题>.md  —— 带 YAML front matter 的 Markdown（Obsidian 直接能读）
 *   2. items.json              —— 完整字段快照，重装/迁移用
 *   3. assets/<id>.webp        —— 正文里引用的图片（display 档）
 *   4. highlights.md           —— 所有高亮汇总（便于整段回顾）
 *   5. README.md               —— 说明这个包里每个文件是什么
 *
 * 为什么图片只导 display 档：原图本来就没落盘（ADR-013），
 * display 是 2000px 的 webp，足够重排版和再压缩。
 */
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import yazl from 'yazl';

export type ExportItem = {
  id: string;
  title: string | null;
  url: string | null;
  author: string | null;
  siteName: string | null;
  source: string;
  type: string;
  status: string;
  excerpt: string | null;
  contentHtml: string | null;
  contentText: string | null;
  wordCount: number;
  savedAt: Date;
  publishedAt: Date | null;
  collectionName: string | null;
  tags: string[];
  highlights: { quote: string; note: string | null }[];
  /** 正文里引用到的图片：storageKey（相对 assetsDir）→ 导出用的文件名 */
  images: { storageKey: string; name: string }[];
};

/** 文件名里不能出现的字符（按最保守的跨平台集合处理） */
function safeName(input: string, fallback: string): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
}

function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

/** YAML front matter：Obsidian / Hugo / 大多数笔记工具都认 */
function frontMatter(item: ExportItem): string {
  const lines = ['---'];
  if (item.title) lines.push(`title: ${JSON.stringify(item.title)}`);
  if (item.url) lines.push(`url: ${item.url}`);
  if (item.author) lines.push(`author: ${JSON.stringify(item.author)}`);
  if (item.siteName) lines.push(`site: ${JSON.stringify(item.siteName)}`);
  lines.push(`source: ${item.source}`);
  lines.push(`saved: ${item.savedAt.toISOString()}`);
  if (item.publishedAt) lines.push(`published: ${item.publishedAt.toISOString()}`);
  if (item.collectionName) lines.push(`collection: ${JSON.stringify(item.collectionName)}`);
  if (item.tags.length > 0) {
    lines.push('tags:');
    for (const tag of item.tags) lines.push(`  - ${JSON.stringify(tag)}`);
  }
  lines.push(`words: ${item.wordCount}`);
  lines.push('---');
  return lines.join('\n');
}

/**
 * 正文转 Markdown。
 *
 * 不做完整的 HTML→MD 转换器（那是个无底洞），只处理阅读场景真正会丢信息的部分：
 * 标题层级、段落、列表、引用、代码、图片、链接、加粗/斜体。
 * 认不出的标签直接剥掉但**保留文字**——宁可丢样式，不能丢内容。
 */
export function htmlToMarkdown(html: string): string {
  let s = html;

  // 代码块先保护起来，避免里面的 < > 被后续规则破坏
  const codeBlocks: string[] = [];
  s = s.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const text = inner
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    codeBlocks.push(`\n\`\`\`\n${text.trim()}\n\`\`\`\n`);
    return `\u0000CODE${codeBlocks.length - 1}\u0000`;
  });

  s = s
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n')
    .replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '\n##### $1\n')
    .replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '\n###### $1\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      return `\n${text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')}\n`;
    })
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    // 图片：属性顺序不定（src 可能在前也可能在后），所以整标签取出来再解析
    .replace(/<img\b[^>]*>/gi, (tag: string) => {
      const src = tag.match(/\ssrc="([^"]*)"/i)?.[1] ?? '';
      const alt = tag.match(/\salt="([^"]*)"/i)?.[1] ?? '';
      return src ? `![${alt}](${src})` : '';
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

  // 还原代码块
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeBlocks[Number(idx)] ?? '');

  return s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type ExportOptions = {
  /** 导出包内的根目录名 */
  name: string;
  /** 磁盘上的资源根目录 */
  assetsDir: string;
};

export type ExportResult = {
  path: string;
  bytes: number;
  itemCount: number;
  assetCount: number;
  cleanup: () => Promise<void>;
};

/**
 * 生成 zip。
 *
 * 先写临时文件再流给客户端：整包可能有几百 MB（图片），
 * 全部读进内存会在 NAS 上直接吃满。
 */
export async function buildExportZip(
  items: ExportItem[],
  options: ExportOptions,
): Promise<ExportResult> {
  const dir = await mkdtemp(join(tmpdir(), 'pb-export-'));
  const zipPath = join(dir, `${safeName(options.name, 'export')}.zip`);
  const zip = new yazl.ZipFile();

  const out = createWriteStream(zipPath);
  const done = new Promise<void>((resolve, reject) => {
    zip.outputStream.pipe(out).on('close', resolve).on('error', reject);
    zip.outputStream.on('error', reject);
  });

  // ── Markdown 条目 ──────────────────────────────────
  const usedNames = new Set<string>();

  for (const item of items) {
    const day = isoDay(item.savedAt);
    const base = `${day}-${safeName(item.title ?? '(无标题)', item.id.slice(0, 8))}`;
    let name = `items/${base}.md`;
    let n = 2;
    while (usedNames.has(name)) name = `items/${base}-${n++}.md`;
    usedNames.add(name);

    // 正文里的图片地址换成包内相对路径
    let body = item.contentHtml ? htmlToMarkdown(item.contentHtml) : (item.contentText ?? '');
    for (const img of item.images) {
      body = body.split(img.storageKey).join(`../assets/${img.name}`);
      // 也处理已渲染成 /api/v1/assets/<id>/... 的地址
      body = body.split(`/api/v1/assets/${img.name}`).join(`../assets/${img.name}`);
    }

    const parts = [frontMatter(item), '', `# ${item.title ?? '（无标题）'}`, ''];
    if (item.highlights.length > 0) {
      parts.push('## 高亮', '');
      for (const hl of item.highlights) {
        parts.push(`> ${hl.quote}`, '');
        if (hl.note) parts.push(`备注：${hl.note}`, '');
      }
    }
    parts.push(body, '');
    const md = parts.join('\n');

    zip.addBuffer(Buffer.from(md, 'utf8'), name);
  }

  // ── 图片 ───────────────────────────────────────────
  let assetCount = 0;
  for (const item of items) {
    for (const img of item.images) {
      const abs = join(options.assetsDir, img.storageKey);
      try {
        const info = await stat(abs);
        if (!info.isFile()) continue;
        zip.addFile(abs, `assets/${img.name}`);
        assetCount += 1;
      } catch {
        // 文件丢了就跳过：导出要尽量完整，不能因为一张图整体失败
      }
    }
  }

  // ── items.json：完整快照 ────────────────────────────
  zip.addBuffer(
    Buffer.from(
      JSON.stringify(
        items.map((i) => ({
          id: i.id,
          title: i.title,
          url: i.url,
          author: i.author,
          siteName: i.siteName,
          source: i.source,
          type: i.type,
          status: i.status,
          excerpt: i.excerpt,
          contentText: i.contentText,
          wordCount: i.wordCount,
          savedAt: i.savedAt.toISOString(),
          publishedAt: i.publishedAt?.toISOString() ?? null,
          collection: i.collectionName,
          tags: i.tags,
          highlights: i.highlights,
        })),
        null,
        2,
      ),
      'utf8',
    ),
    'items.json',
  );

  // ── 高亮汇总 ───────────────────────────────────────
  const hlLines = ['# 高亮汇总', ''];
  for (const item of items) {
    if (item.highlights.length === 0) continue;
    hlLines.push(`## ${item.title ?? '（无标题）'}`, '');
    if (item.url) hlLines.push(item.url, '');
    for (const hl of item.highlights) {
      hlLines.push(`> ${hl.quote}`, '');
      if (hl.note) hlLines.push(`备注：${hl.note}`, '');
    }
  }
  zip.addBuffer(Buffer.from(hlLines.join('\n'), 'utf8'), 'highlights.md');

  // ── 说明文件 ───────────────────────────────────────
  zip.addBuffer(
    Buffer.from(
      [
        '# 个人bookmark 导出包',
        '',
        `导出时间：${new Date().toISOString()}`,
        `条目数：${items.length}`,
        `图片数：${assetCount}`,
        '',
        '## 目录结构',
        '',
        '| 路径 | 内容 |',
        '|---|---|',
        '| `items/*.md` | 每条一篇 Markdown，带 YAML front matter（Obsidian 可直接当库打开） |',
        '| `assets/` | 正文引用的图片（2000px webp，原图本来就没落盘） |',
        '| `items.json` | 全字段快照，重装或迁移用 |',
        '| `highlights.md` | 所有高亮汇总 |',
        '',
        '## 怎么用',
        '',
        '1. **当笔记库**：把整个文件夹拖进 Obsidian，选「作为仓库打开」',
        '2. **迁移**：保留 `items.json`，图片在 `assets/`',
        '3. **备份**：这个 zip 就是完整内容快照（不含登录凭据、不含 cookie）',
        '',
        '> 注意：导出包**不包含**站点 Cookie 与访问令牌，也不包含数据库本身。',
        '> 完整灾难恢复请用 `scripts/backup.sh`（pg_dump + data 目录）。',
        '',
      ].join('\n'),
      'utf8',
    ),
    'README.md',
  );

  zip.end();
  await done;

  const info = await stat(zipPath);

  return {
    path: zipPath,
    bytes: info.size,
    itemCount: items.length,
    assetCount,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

/** 把临时文件包成 Web ReadableStream，交给 NextResponse */
export function fileStream(path: string): ReadableStream<Uint8Array> {
  return Readable.toWeb(createReadStreamSafe(path)) as ReadableStream<Uint8Array>;
}

function createReadStreamSafe(path: string) {
  // 单独包一层：便于将来换成带 range 的实现
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return createNodeReadStream(path);
}

import { createReadStream as createNodeReadStream } from 'node:fs';
