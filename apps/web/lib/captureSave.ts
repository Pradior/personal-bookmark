/**
 * 「保存一条链接」的共用逻辑
 *
 * 抽出来的原因：网页保存框、浏览器扩展、以及手机快捷指令都是"给个 URL 存下来"，
 * 三条入口共用同一套去重与入队语义。各写一份的话，去重规则迟早会分叉 ——
 * 比如快捷指令绕过去重，同一篇文章会被存两遍。
 *
 * 语义沿用 SPEC §5.3：**先入库，再异步抓**。入队失败也要留下条目。
 */
import { eq } from 'drizzle-orm';
import { canonicalizeUrl, extractFirstUrl, parseUrl } from '@pb/core';
import { getDb, item } from '@pb/db';
import { ApiError } from './api';
import { enqueueCapture } from './queue';

export type SaveLinkInput = {
  /** 用户/客户端给的原始文本，可能带分享文案 */
  raw: string;
  /** 客户端路由提示（扩展 = 'extension'，快捷指令 = 'shortcut'，企业微信 = 'wecom'） */
  client?: string;
  hint?: Record<string, unknown>;
  /** 扩展抓到的整页 HTML */
  html?: string;
  /** 已存在时用新内容覆盖重抓 */
  overwrite?: boolean;
  collectionId?: string | null;
  /**
   * 额外写进 meta 的字段。
   *
   * 企业微信那侧要记下「是谁发的」，抓完才能主动回一条结果给他。
   * 塞在 meta 里而不是新建列：这是客户端上下文，不是业务字段。
   */
  metaExtra?: Record<string, unknown>;
};

export type SaveLinkResult = {
  itemId: string;
  jobId: string | null;
  status: 'queued' | 'duplicate';
  duplicate: boolean;
};

export async function saveLinkCapture(input: SaveLinkInput): Promise<SaveLinkResult> {
  const rawUrl = extractFirstUrl(input.raw) ?? input.raw;
  const parsed = parseUrl(rawUrl);
  if (!parsed) throw new ApiError(400, 'BAD_REQUEST', '认不出这是个链接');

  const canonical = canonicalizeUrl(rawUrl);
  if (!canonical) throw new ApiError(400, 'BAD_REQUEST', '链接无法规范化');

  const db = getDb();
  const hasClientHtml = typeof input.html === 'string' && input.html.length > 200;

  const dup = await db
    .select({ id: item.id })
    .from(item)
    .where(eq(item.canonicalUrl, canonical.canonicalUrl))
    .limit(1);

  if (dup[0]) {
    if (input.overwrite && hasClientHtml) {
      await db
        .update(item)
        .set({
          status: 'inbox',
          readAt: null,
          readProgress: 0,
          trashedAt: null,
          fetchState: 'queued',
          fetchError: null,
          title: null,
          author: null,
          excerpt: null,
          contentHtml: null,
          contentText: null,
          wordCount: 0,
          coverAssetId: null,
          fetchedAt: null,
          updatedAt: new Date(),
          meta: {
            clientHtml: input.html,
            client: input.client,
            hint: input.hint,
            overwrittenAt: new Date().toISOString(),
          },
        })
        .where(eq(item.id, dup[0].id));

      let jobId: string | null = null;
      try {
        jobId = await enqueueCapture(dup[0].id);
      } catch (err) {
        console.error('[capture] 覆盖入队失败', err);
      }

      return { itemId: dup[0].id, jobId, status: 'queued', duplicate: false };
    }

    return { itemId: dup[0].id, jobId: null, status: 'duplicate', duplicate: true };
  }

  const [inserted] = await db
    .insert(item)
    .values({
      type: 'article',
      source: canonical.source,
      status: 'inbox',
      url: canonical.url,
      canonicalUrl: canonical.canonicalUrl,
      title: (input.hint?.title as string | undefined) ?? null,
      author: (input.hint?.author as string | undefined) ?? null,
      excerpt: (input.hint?.excerpt as string | undefined) ?? null,
      collectionId: input.collectionId ?? null,
      fetchState: 'queued',
      fetchedAt: null,
      meta: {
        ...(input.metaExtra ?? {}),
        ...(hasClientHtml
          ? { clientHtml: input.html, client: input.client, hint: input.hint }
          : { client: input.client, hint: input.hint }),
      },
    })
    .returning({ id: item.id });

  if (!inserted) throw new ApiError(500, 'INTERNAL', '写入条目失败');

  let jobId: string | null = null;
  try {
    jobId = await enqueueCapture(inserted.id);
  } catch (err) {
    // 入队失败不该让用户白丢一次保存：条目已经在库里了，标成 failed 让他能重试
    console.error('[capture] 入队失败', err);
    await db
      .update(item)
      .set({ fetchState: 'failed', fetchError: '任务入队失败，可点重试' })
      .where(eq(item.id, inserted.id));
    throw new ApiError(503, 'DB_UNAVAILABLE', '任务队列暂时不可用，条目已保存，稍后可重试');
  }

  return { itemId: inserted.id, jobId, status: 'queued', duplicate: false };
}
