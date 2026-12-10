/**
 * capture 任务（SPEC T1.3–T1.6 的编排）
 *
 * 流程：选 adapter → 下载图片 → 清洗 → 写库。
 * 原则：单张图失败不拖跨整篇；整篇解析失败也要留住条目（SPEC §6.2 底线）。
 */
import { gzipSync } from 'node:zlib';
import { eq } from 'drizzle-orm';
import { item, snapshot, type Database } from '@pb/db';
import {
  applyHints,
  buildLocalEmbedding,
  captureWithFallback,
  FetchError,
  htmlToText,
  sanitizeContent,
  type CaptureHints,
  type ImageMap,
} from '@pb/core';
import { ingestImage } from '../assets';
import { ingestVideo } from '../video';
import { findCredential, type SiteCredential } from '../credentials';
import {
  browserEnabled,
  preferBrowser,
  probeVideoWithBrowser,
  renderWithBrowser,
} from '../browser';
import { classifyAndTag, aiAllowedForItem, attachLlmTags } from '../classifyItem';
import { classifyWithLlm, readLlmConfig } from '../llmClient';
import {
  buildDoneMessage,
  buildFailMessage,
  notifyChannel,
  notifyUser,
} from '../wecomNotify';

export type CaptureJobData = {
  itemId: string;
};

export type CaptureEnv = {
  db: Database;
  assetsDir: string;
  /** 用于解密站点凭据 */
  authSecret: string;
  maxAssetBytes: number;
  /** 视频单条上限（字节）：默认 500MB，比图片大得多但不至于塞满盘 */
  maxVideoBytes: number;
  /** 视频总量上限（字节），0 = 不限 */
  maxVideoTotalBytes: number;
  displayMaxEdge: number;
  displayQuality: number;
};

export async function runCapture(data: CaptureJobData, env: CaptureEnv): Promise<void> {
  const { db } = env;
  const itemId = data.itemId;

  const rows = await db.select().from(item).where(eq(item.id, itemId)).limit(1);
  const row = rows[0];
  if (!row) {
    console.warn(`[capture] 条目不存在: ${itemId}`);
    return;
  }

  // 速记没有来源链接，不会进抓取队列；真进来了就是数据不一致
  const url = row.url;
  if (!url) {
    console.warn(`[capture] 条目没有来源链接，跳过: ${itemId}`);
    await db
      .update(item)
      .set({ fetchState: 'failed', fetchError: '该条目没有来源链接，无法抓取' })
      .where(eq(item.id, itemId));
    return;
  }

  console.log(`[capture] 开始处理 ${itemId} ${url.slice(0, 90)}`);

  const setState = async (
    patch: Partial<typeof item.$inferInsert>,
  ): Promise<void> => {
    await db.update(item).set(patch).where(eq(item.id, itemId));
  };

  // 客户端上下文（哪个入口送的、企业微信是谁发的）。
  // 提到 try 外面：catch 分支也要用它发失败通知。
  const meta = (row.meta ?? {}) as Record<string, unknown>;

  try {
    await setState({ fetchState: 'fetching', fetchError: null });

    // 客户端（扩展 / 粘贴正文）送来的 HTML 优先 —— 这是绕开反爬的正路
    const clientHtml = typeof meta.clientHtml === 'string' ? meta.clientHtml : undefined;

    // 站点凭据（Cookie）：未登录只给空壳的站点靠它拿内容
    const credential: SiteCredential | null = await findCredential(
      db,
      new URL(url).hostname,
      env.authSecret,
    ).catch(() => null);

    if (credential) {
      console.log(`[capture] 使用站点凭据: ${credential.domain}`);
    }

    /**
     * 已知必须跑 JS 的站点（小红书 / 抖音 / 知乎 / 海外社交）：
     * 直接走浏览器，跳过那次注定失败的请求。
     *
     * 客户端送来 HTML（扩展 / 粘贴正文）时不用浏览器 —— 那已经是最好的输入。
     */
    let renderedHtml = clientHtml;
    let effectiveUrl = url;
    let viaBrowser = false;
    let captchaBlocked = false;

    if (!renderedHtml && preferBrowser(url)) {
      console.log(`[capture] 该站点需要 JS 渲染，直接走无头浏览器 ${url.slice(0, 80)}`);
      const rendered = await renderWithBrowser(url, {
        cookie: credential?.cookie,
        cookieDomain: credential?.domain,
        userAgent: credential?.userAgent,
      });
      if (rendered) {
        renderedHtml = rendered.html;
        if (rendered.finalUrl && /^https?:\/\//i.test(rendered.finalUrl)) {
          effectiveUrl = rendered.finalUrl;
        }
        if (rendered.captchaBlocked) {
          captchaBlocked = true;
          console.warn(`[capture] 目标站点触发人机验证（验证码拦截）: ${url.slice(0, 80)}`);
        }
        viaBrowser = true;
      } else {
        // 浏览器不可用时退回普通抓取，至少还能存下标题和摘要
        console.warn('[capture] 浏览器渲染不可用，退回普通抓取');
      }
    }

    /**
     * 跑一次 adapter 链，把"抛错"和"返回空"统一成同一形状。
     *
     * 为什么必须包 try/catch：wechat 对 JS 空壳页会抛 FetchError('blocked')
     * （提示用户用扩展），而抛错会直接跳出 captureWithFallback。
     * 之前那个 throw 写在浏览器接入之前，结果**把浏览器这条路短路了** ——
     * 日志里只有失败，pb-browser 一条请求都收不到。（2026-11-27 真机）
     */
    const runAdapters = async (html: string | undefined, targetUrl = effectiveUrl) => {
      try {
        const r = await captureWithFallback({
          url: new URL(targetUrl),
          html,
          cookie: credential?.cookie,
          userAgent: credential?.userAgent,
          referer: credential?.referer,
        });
        return { result: r.result, tried: r.tried, error: null as string | null };
      } catch (err) {
        if (err instanceof FetchError) {
          // blocked / 需要登录 之类：adapter 有明确诊断，原样保留给最终提示
          return { result: null, tried: [] as string[], error: err.message };
        }
        throw err;
      }
    };

    const first = await runAdapters(renderedHtml);
    let result = first.result;
    let tried = first.tried;
    let adapterError = first.error;

    /**
     * 还没用浏览器、且普通抓取失败（返回空 **或抛错**）时，试一次浏览器。
     *
     * 为什么不在之前：渲染一次 2–5 秒，而大多数站点（公众号图文、
     * 普通网页）直接 fetch 就够了。只有"抓不到内容"时才值得付这个代价。
     *
     * 没配 BROWSER_URL（没起浏览器容器）时这里直接跳过，行为与以前一致。
     */
    if (!result && !viaBrowser && browserEnabled()) {
      console.log(`[capture] 普通抓取失败，改用无头浏览器渲染 ${url.slice(0, 80)}`);
      const rendered = await renderWithBrowser(url, {
        cookie: credential?.cookie,
        cookieDomain: credential?.domain,
        userAgent: credential?.userAgent,
      });

      if (rendered) {
        // 先把浏览器看到的东西打出来：如果它自己也只拿到空壳，
        // 后面的解析失败就是必然的，看这行立刻能分清
        console.log(
          `[capture] 浏览器渲染结果：${rendered.html.length}B，` +
            `可见文字 ${rendered.textLength ?? '?'} 字，` +
            `js_content=${rendered.hasJsContent ? '有' : '无'}，` +
            `title=${JSON.stringify((rendered.title ?? '').slice(0, 30))}`,
        );

        const secondTarget =
          rendered.finalUrl && /^https?:\/\//i.test(rendered.finalUrl)
            ? rendered.finalUrl
            : effectiveUrl;
        const second = await runAdapters(rendered.html, secondTarget);
        if (second.result) {
          result = second.result;
          tried = second.tried;
          adapterError = null;
          viaBrowser = true;
          console.log(
            `[capture] 浏览器渲染后解析成功：${rendered.html.length}B → ` +
              `${second.result.images.length} 张图`,
          );
        } else {
          console.warn(
            `[capture] 浏览器渲染了，但${second.error ?? ` ${second.tried.join(' → ')} 仍抽不出正文`}`,
          );
          adapterError = second.error ?? adapterError;
        }
      }
    }

    /**
     * 整篇解析都失败，但这是视频站：直接用浏览器探测视频流。
     *
     * 抖音/小红书的"正文"经常压根拿不到（纯前端 + 风控），
     * 但只要能拦到 .mp4，至少能把视频与封面存下来 ——
     * 比只留一个裸链接有用得多。
     */
    if (!result && !captchaBlocked && !adapterError && browserEnabled() && preferBrowser(url)) {
      const probe = await probeVideoWithBrowser(url, {
        cookie: credential?.cookie,
        cookieDomain: credential?.domain,
        userAgent: credential?.userAgent,
      }).catch(() => null);
      if (probe?.captchaBlocked) {
        captchaBlocked = true;
      }
      // 严禁落回 hits[0]：hits 里混着图片和 m3u8，必须明确只取 mp4
      const mp4Hits = probe?.captchaBlocked
        ? []
        : (probe?.hits ?? []).filter((h) => h.kind === 'mp4');
      const best = mp4Hits[0] ?? null;
      const fallbackMp4s = mp4Hits.slice(1, 5).map((h) => h.url);

      /**
       * 探测到的图片也接上：选择器改版的站点（小红书）靠这条兜底。
       * 网络层拦到的图已经过尺寸过滤，比猜 class 名可靠；
       * 触发人机验证时绝不存页面里的验证码图/营业执照。
       */
      const probeImages = probe?.captchaBlocked
        ? []
        : (probe?.hits ?? []).filter((h) => h.kind === 'image').slice(0, 24);

      if (best || probeImages.length > 0) {
        const host = new URL(url).hostname;
        const source: 'xhs' | 'douyin' | 'web' = host.includes('xiaohongshu')
          ? 'xhs'
          : host.includes('douyin')
            ? 'douyin'
            : 'web';

        const images = probeImages.map((h, i) => ({
          key: `img-${i + 1}`,
          url: h.url,
          referer: probe?.finalUrl ?? url,
        }));

        result = {
          type: best ? 'video' : 'image',
          source,
          title: probe?.title?.trim() || undefined,
          contentHtml: images
            .map((img) => `<p><img data-pb-img="${img.key}" /></p>`)
            .join('\n'),
          contentText: '',
          images,
          coverUrl: probe?.coverUrl ?? images[0]?.url,
          coverReferer: url,
          ...(best
            ? {
                video: {
                  url: best.url,
                  ...(fallbackMp4s.length > 0 ? { fallbackUrls: fallbackMp4s } : {}),
                  coverUrl: probe?.coverUrl ?? null,
                },
              }
            : {}),
          meta: { finalUrl: probe?.finalUrl ?? url, via: 'browser-probe' },
          warnings: [
            best
              ? '正文没解析出来，已保存视频流与封面'
              : `正文没解析出来，已从网络层保存 ${images.length} 张图片`,
          ],
        };
        tried = [...tried, 'browser-probe'];
        console.log(
          `[capture] 解析失败但网络层拦到 ` +
            `${best ? `视频 ${Math.round(best.bytes / 1024)}KB` : '0 视频'}、` +
            `${probeImages.length} 张图片，按${best ? '视频' : '图片'}保存`,
        );
      }
    }

    if (!result) {
      // 这条必须打：否则日志里只有"开始处理"，看不出到底哪一步失败
      console.warn(
        `[capture] 解析失败 ${itemId}：${adapterError ?? tried.join(' → ')}` +
          `${clientHtml ? `（客户端 HTML ${Math.round(clientHtml.length / 1024)}KB）` : '（服务端抓取）'}`,
      );

      const browserHint = browserEnabled()
        ? '已尝试无头浏览器渲染仍失败'
        : '这类页面需要前端渲染，可以启用浏览器容器或改用扩展保存';
      const captchaMessage = captchaBlocked
        ? credential
          ? '目标站点触发了人机验证（验证码拦截），当前站点 Cookie 可能已过期。请在「设置 → 站点凭据」更新 Cookie 后重试，或在浏览器中打开后用扩展保存。'
          : '目标站点触发了人机验证（验证码拦截），无法自动抓取。请在「设置 → 站点凭据」添加该站点登录 Cookie 后重试，或在浏览器中打开后用扩展保存。'
        : null;
      // adapter 自己给了明确诊断（比如"正文是 JS 渲染的"）就直接用它，
      // 别在外面再套一层"解析不出正文"把它盖掉
      const message = captchaMessage
        ? captchaMessage
        : adapterError
          ? `${adapterError}${browserEnabled() ? '（已尝试浏览器渲染，仍不成功）' : ''}`
          : `解析不出正文（adapter: ${tried.join(' → ')}）。${browserHint}。`;

      await setState({
        fetchState: 'failed',
        fetchError: message,
        fetchedAt: new Date(),
      });
      return;
    }

    // 把扩展在页面里按渲染尺寸筛出来的图片并进来。
    // 小红书的配图是懒加载的，服务端 HTML 里没有；扩展抓 DOM 时也可能没滚到底。
    const hint = (meta.hint ?? undefined) as CaptureHints | undefined;
    result = applyHints(result, hint, {
      referer: credential?.referer,
      userAgent: credential?.userAgent,
      cookie: credential?.cookie,
    });
    // viaBrowser 属于正常抓取通道信息，不放进 warnings —— 否则卡片会误报「⚠ 内容不完整」
    if (hint?.images?.length) {
      console.log(
        `[capture] 客户端提示图片 ${hint.images.length} 张，合并后共 ${result.images.length} 张`,
      );
    }

    // ── 图片 ────────────────────────────────────────────
    await setState({ fetchState: 'assets' });

    const imageMap: ImageMap = {};
    const ingested = new Map<string, string>(); // key → assetId

    await mapLimit(result.images, 3, async (img) => {
      const out = await ingestImage(db, {
        url: img.url,
        referer: img.referer,
        userAgent: img.userAgent,
        cookie: img.cookie,
        itemId,
        assetsDir: env.assetsDir,
        maxBytes: env.maxAssetBytes,
        displayMaxEdge: env.displayMaxEdge,
        displayQuality: env.displayQuality,
      });
      if (!out) return;
      ingested.set(img.key, out.assetId);
      imageMap[img.key] = {
        assetId: out.assetId,
        width: out.width,
        height: out.height,
        sourceAvailable: out.sourceAvailable,
      };
    });

    const okCount = ingested.size;
    if (okCount < result.images.length) {
      result.warnings.push(
        `${result.images.length - okCount} 张图片下载失败，正文中已移除`,
      );
    }

    // ── 清洗 ────────────────────────────────────────────
    const contentHtml = sanitizeContent(result.contentHtml, imageMap);
    const contentText = htmlToText(contentHtml) || result.contentText;

    // 封面：优先用文章自己声明的，否则退到第一张成功下载的图
    let coverAssetId: string | undefined;
    if (result.coverUrl) {
      const match = result.images.find((i) => i.url === result.coverUrl);
      if (match) coverAssetId = ingested.get(match.key);
    }
    if (!coverAssetId) {
      coverAssetId = result.images
        .map((i) => ingested.get(i.key))
        .find((id): id is string => Boolean(id));
    }

    /**
     * ── 视频 ────────────────────────────────────────────
     *
     * adapter 找到直链就下（不转码、不抽帧，原样存）。
     * 下载失败或没有直链时**不影响条目**：封面和链接照样入库，
     * 只是 type 保持 article —— 这比整条失败有用得多。
     */
    /**
     * 视频源：优先用 adapter 找到的（小红书能直接拿到 originVideoKey），
     * 没有的话对"必须渲染才出流"的站点再试一次浏览器拦截（抖音）。
     */
    let videoSource = result.video ?? null;
    const mayHaveVideo =
      result.type !== 'image' && (result.source === 'douyin' || result.source === 'xhs');
    if (!videoSource && mayHaveVideo && browserEnabled() && preferBrowser(url)) {
      const probe = await probeVideoWithBrowser(url, {
        cookie: credential?.cookie,
        cookieDomain: credential?.domain,
        userAgent: credential?.userAgent,
      });
      const mp4Hits = (probe?.hits ?? []).filter((h) => h.kind === 'mp4');
      const best = mp4Hits[0] ?? null;
      const hasM3u8Only = !best && Boolean(probe?.hits.some((h) => h.kind === 'm3u8'));
      if (best) {
        videoSource = {
          url: best.url,
          ...(mp4Hits.length > 1 ? { fallbackUrls: mp4Hits.slice(1, 5).map((h) => h.url) } : {}),
          coverUrl: probe?.coverUrl ?? null,
        };
        console.log(`[capture] 浏览器拦截到视频 ${best.kind} ${Math.round(best.bytes / 1024)}KB`);
      } else if (hasM3u8Only) {
        result.warnings.push('视频为 HLS 分片流（m3u8），暂不支持离线下载，只保存了封面与链接');
      } else {
        result.warnings.push('没在页面里找到视频流（可能要登录或被风控），只保存了封面与链接');
      }
    }

    let videoAssetId: string | null = null;
    let itemType = result.type;
    if (videoSource?.url) {
      await setState({ fetchState: 'assets' });
      const videoCandidates = [videoSource.url, ...(videoSource.fallbackUrls ?? [])];
      let video: Awaited<ReturnType<typeof ingestVideo>> = null;
      for (const candidateUrl of videoCandidates) {
        video = await ingestVideo(db, {
          url: candidateUrl,
          referer: result.coverReferer ?? finalUrlOrUndefined(result.meta.finalUrl),
          cookie: credential?.cookie,
          userAgent: credential?.userAgent ?? undefined,
          itemId,
          assetsDir: env.assetsDir,
          maxBytes: env.maxVideoBytes,
          quotaBytes: env.maxVideoTotalBytes,
        });
        if (video) break;
      }

      if (video && 'quotaExceeded' in video) {
        result.warnings.push(
          '视频配额已满，这条只保存了封面与链接。清理回收站或在设置里调大 MAX_VIDEO_TOTAL_BYTES 后可再抓一次。',
        );
      } else if (video) {
        videoAssetId = video.assetId;
        itemType = 'video';
        console.log('[capture] 视频已存 ' + Math.round(video.bytes / 1024) + 'KB mime=' + video.mime);
      } else {
        result.warnings.push('视频没能下载下来（可能链接有时效或需要登录），只保存了封面与链接');
      }

      // 视频封面单独抓一张当卡片图
      if (!coverAssetId && videoSource.coverUrl) {
        const cover = await ingestImage(db, {
          url: videoSource.coverUrl,
          referer: result.coverReferer ?? undefined,
          userAgent: credential?.userAgent ?? undefined,
          cookie: credential?.cookie,
          itemId,
          assetsDir: env.assetsDir,
          maxBytes: env.maxAssetBytes,
          displayMaxEdge: env.displayMaxEdge,
          displayQuality: env.displayQuality,
        });
        if (cover) coverAssetId = cover.assetId;
      }
    }

    // 兜底：有显式封面但正文里没带图（如 B 站视频因地区/体积跳过视频流时）也要留住封面图
    if (!coverAssetId && result.coverUrl) {
      const cover = await ingestImage(db, {
        url: result.coverUrl,
        referer: result.coverReferer ?? undefined,
        userAgent: credential?.userAgent ?? undefined,
        cookie: credential?.cookie,
        itemId,
        assetsDir: env.assetsDir,
        maxBytes: env.maxAssetBytes,
        displayMaxEdge: env.displayMaxEdge,
        displayQuality: env.displayQuality,
      });
      if (cover) coverAssetId = cover.assetId;
    }

    // ── 落库 ────────────────────────────────────────────
    await setState({
      type: itemType,
      source: result.source,
      title: result.title ?? null,
      author: result.author ?? null,
      siteName: result.siteName ?? null,
      excerpt: result.excerpt ?? null,
      publishedAt: result.publishedAt ?? null,
      contentHtml,
      contentText,
      wordCount: countWords(contentText),
      embedding: buildLocalEmbedding({
        title: result.title ?? null,
        excerpt: result.excerpt ?? null,
        text: contentText,
      }),
      coverAssetId: coverAssetId ?? null,
      adapterId: tried[0] ?? null,
      fetchState: 'done',
      fetchError: result.warnings.length > 0 ? result.warnings.join('; ') : null,
      fetchedAt: new Date(),
      updatedAt: new Date(),
      meta: {
        ...meta,
        clientHtml: undefined,
        imageCount: result.images.length,
        imagesStored: okCount,
        warnings: result.warnings,
        finalUrl: result.meta.finalUrl,
        viaBrowser: viaBrowser || undefined,
        videoAssetId: videoAssetId ?? undefined,
      },
    });

    if (result.rawSnapshot) {
      const gz = gzipSync(Buffer.from(result.rawSnapshot, 'utf8'));
      await db.insert(snapshot).values({
        itemId,
        rawGz: gz.toString('base64'),
        bytes: result.rawSnapshot.length,
      });
    }

    // ── L1 规则分类 ─────────────────────────────────────
    // 只加标签、不删用户手动打的标签。失败不影响抓取结果本身。
    try {
      const applied = await classifyAndTag(itemId, {
        source: result.source,
        // meta 是 Record<string, unknown>，取终态 URL 时要收窄
        url: typeof result.meta.finalUrl === 'string' ? result.meta.finalUrl : url,
        siteName: result.siteName ?? null,
        title: result.title ?? null,
        contentText,
        author: result.author ?? null,
      });
      if (applied.tags.length > 0) {
        console.log(
          `[capture] 自动分类：${applied.tags.join(' / ')}` +
            `（新增 ${applied.added} 个，命中 ${applied.hits.map((h) => h.rule).join(', ')}）`,
        );
      }
    } catch (err) {
      console.warn(
        `[capture] 自动分类失败（不影响抓取）：${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // ── L3 LLM 打标（可选，默认关闭）────────────────────
    // 只有显式 LLM_CLASSIFY=true 且配了 key 才会走，避免悄悄花钱
    const llmConfig = readLlmConfig();
    if (llmConfig && (await aiAllowedForItem(itemId).catch(() => false))) {
      const suggestion = await classifyWithLlm(
        {
          title: result.title ?? null,
          siteName: result.siteName ?? null,
          author: result.author ?? null,
          contentText,
        },
        llmConfig,
      );
      if (suggestion) {
        const added = await attachLlmTags(itemId, suggestion.tags).catch(() => 0);
        console.log(
          `[capture] LLM 建议：${suggestion.tags.join(' / ')}` +
            `${suggestion.reason ? `（${suggestion.reason}）` : ''}，新增 ${added} 个`,
        );
      }
    }

    console.log(
      `[capture] 完成 ${itemId}：${contentText.length} 字 / ${okCount} 张图 / adapter=${tried[0]}`,
    );

    // ── 企业微信主动通知 ────────────────────────────────
    // 被动回复只能 5 秒内说话，那时还没抓完。抓完之后再发一条真实结果。
    await notifyWecom(meta, {
      title: result.title ?? null,
      wordCount: countWords(contentText),
      imageCount: okCount,
      warnings: result.warnings,
      url,
    });
  } catch (err) {
    const message =
      err instanceof FetchError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);

    console.error(`[capture] 失败 ${itemId}: ${message}`);
    await setState({
      fetchState: 'failed',
      fetchError: message.slice(0, 500),
      fetchedAt: new Date(),
      updatedAt: new Date(),
    }).catch((e: unknown) => console.error('[capture] 写失败状态也失败了', e));

    // 企业微信来源的，也回一条失败通知 —— 否则用户以为存上了
    await notifyWecom(meta, { error: message, url });
  }
}

/**
 * 给企业微信来源的条目发一条结果通知。
 *
 * 通道优先级在 notifyUser 里决定（群机器人 webhook > 应用消息）。
 * webhook 模式下消息发到群里，不需要接收人；应用消息才需要 wecomFromUser。
 * 任何失败都只告警：通知是附加价值，不该影响抓取结果。
 */
async function notifyWecom(
  meta: Record<string, unknown>,
  payload:
    | {
        title: string | null;
        wordCount: number;
        imageCount: number;
        warnings: string[];
        url: string | null;
      }
    | { error: string | null; url: string | null },
): Promise<void> {
  const toUser = typeof meta.wecomFromUser === 'string' ? meta.wecomFromUser : null;

  // 没有接收人、又没有 webhook 通道时直接跳过
  if (!toUser && notifyChannel() !== 'webhook') return;
  if (notifyChannel() === 'none') return;

  const content =
    'error' in payload
      ? buildFailMessage(payload.error, payload.url)
      : buildDoneMessage(payload);

  const result = await notifyUser(toUser, content);
  if (result.ok) {
    console.log(`[capture] 已发送企业微信通知（${notifyChannel()}）`);
  }
}

/** 中文按字、英文按词 */
function countWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z0-9]+/g) ?? []).length;
  return cjk + latin;
}

/** 限制并发，别让 N100 同时开十几个 sharp */
async function mapLimit<T>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length || 1) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      await fn(items[index] as T, index);
    }
  });
  await Promise.all(workers);
}

/** meta 里的 finalUrl 是 unknown，取成 string | undefined */
function finalUrlOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
