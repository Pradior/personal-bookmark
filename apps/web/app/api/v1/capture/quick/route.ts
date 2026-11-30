import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { detectQuickInput } from '@pb/core';
import { getDb, item } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { saveLinkCapture } from '@/lib/captureSave';
import { clientKey, rateLimit } from '@/lib/ratelimit';
import { notePreview, textToHtml, titleFromText, countWords } from '@/lib/noteText';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 手机快捷指令用的"一键保存"
 *
 * 为什么不直接复用 /api/v1/capture：
 *   1. 那个接口要 JSON body，快捷指令里拼 JSON 多两步、也容易出错
 *   2. 那个接口只能存链接；手机上"随手记一句话"也得能存
 *   3. 那个接口 409 表示重复，快捷指令里不好处理；这里统一回 200 + duplicate 标记
 *
 * 请求：POST，Content-Type: text/plain，body 就是剪贴板/分享内容。
 * 认证：Authorization: Bearer <PAT>，或 ?token=<PAT>（快捷指令里更省事）。
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) {
      throw new ApiError(
        401,
        'UNAUTHORIZED',
        '令牌无效。在设置页生成一个访问令牌，填进快捷指令的 Authorization 头。',
      );
    }

    if (!rateLimit(clientKey(req, 'quick'), 60, 60_000)) {
      throw new ApiError(429, 'RATE_LIMITED', '保存太频繁，稍等一下');
    }

    const raw = await readText(req);
    const detected = detectQuickInput(raw);

    if (detected.kind === 'empty') {
      throw new ApiError(400, 'BAD_REQUEST', '内容为空：剪贴板里没有文字也没有链接');
    }

    if (detected.kind === 'link') {
      const saved = await saveLinkCapture({
        raw: detected.url,
        client: 'shortcut',
        // 分享文案里剩下的那点字，当作摘要留着（多数时候是空的）
        hint: detected.rest ? { excerpt: detected.rest.slice(0, 200) } : undefined,
      });

      return NextResponse.json(
        {
          ok: true,
          kind: 'link',
          itemId: saved.itemId,
          duplicate: saved.duplicate,
          status: saved.status,
          message: saved.duplicate ? '已收藏过，没有重复保存' : '已保存，正在抓取正文',
        },
        { status: 200 },
      );
    }

    // 速记：不需要抓取，直接就是 done 状态
    if (detected.text.length > 100_000) {
      throw new ApiError(400, 'BAD_REQUEST', '文字太长（上限 10 万字）');
    }

    const db = getDb();
    const html = textToHtml(detected.text);

    const [inserted] = await db
      .insert(item)
      .values({
        type: 'note',
        source: 'manual',
        status: 'inbox',
        url: null,
        canonicalUrl: null,
        title: titleFromText(detected.text),
        excerpt: notePreview(detected.text),
        contentHtml: html,
        contentText: detected.text,
        wordCount: countWords(detected.text),
        fetchState: 'done',
        fetchedAt: new Date(),
        meta: { client: 'shortcut' },
      })
      .returning({ id: item.id });

    if (!inserted) throw new ApiError(500, 'INTERNAL', '写入速记失败');

    return NextResponse.json(
      {
        ok: true,
        kind: 'note',
        itemId: inserted.id,
        duplicate: false,
        status: 'saved',
        message: '已存为速记',
      },
      { status: 200 },
    );
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * 读请求体。
 *
 * 兼容三种形态，因为快捷指令里"文本"和"文件"是两种不同的输入类型，
 * 用户不一定分得清该选哪个：
 *   - text/plain / 无 content-type：直接是文本
 *   - application/x-www-form-urlencoded：text=...
 *   - 其它（含 JSON）：尝试按文本读，再尝试解析出 text/url 字段
 */
async function readText(req: NextRequest): Promise<string> {
  const type = (req.headers.get('content-type') ?? '').toLowerCase();

  if (type.includes('application/json')) {
    const data = (await req.json().catch(() => null)) as
      | { text?: unknown; url?: unknown }
      | null;
    const text = typeof data?.text === 'string' ? data.text : '';
    const url = typeof data?.url === 'string' ? data.url : '';
    return `${url}\n${text}`.trim();
  }

  if (type.includes('application/x-www-form-urlencoded')) {
    const form = await req.text();
    const params = new URLSearchParams(form);
    return `${params.get('url') ?? ''}\n${params.get('text') ?? ''}`.trim();
  }

  return (await req.text()).trim();
}

/** GET 版本：给「浏览器书签」和只支持 URL 的自动化工具用 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const text = req.nextUrl.searchParams.get('text') ?? '';
  if (!text) {
    throw new ApiError(400, 'BAD_REQUEST', '缺少 text 参数');
  }

  // 复用 POST 的逻辑：构造一个等价的请求体转发
  const url = req.nextUrl.clone();
  const forwarded = new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'text/plain',
      // GET 时 token 一定在 query 里
      authorization: req.headers.get('authorization') ?? '',
    },
    body: text,
  });

  return POST(forwarded as unknown as NextRequest);
}
