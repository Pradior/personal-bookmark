/**
 * 企业微信「主动发消息」：抓取完成后回一条结果
 *
 * 为什么需要它：被动回复必须在 5 秒内返回，那时正文还没抓完，
 * 只能回一句"正在抓取"。用户永远不知道到底存成什么样。
 *
 * 两个通道，按可用性自动选：
 *
 * 1. **群机器人 webhook**（推荐，尤其是动态 IP）
 *    `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxx`
 *    不受「企业可信IP」限制——它本来就是给 CI/监控在任何机器上调用的。
 *    缺点：发到群里，不能私聊。
 *
 * 2. **应用消息**（需要 agentid + secret）
 *    能私聊给具体的人，但**必须配企业可信IP**，而可信IP只能填固定 IP。
 *    公网出口 IP 会变的话这条路会时不时失败，所以优先级排在 webhook 之后。
 */

export type WecomNotifyConfig = {
  corpId: string;
  secret: string;
  agentId: string;
};

const API_BASE = 'https://qyapi.weixin.qq.com/cgi-bin';

/** 提前 2 分钟续期，避免卡在过期边界上 */
const TOKEN_SAFETY_MS = 120_000;

type TokenCache = { token: string; expiresAt: number; key: string };
let cache: TokenCache | null = null;

/** 连续失败后暂停一段时间，避免每条抓取都白等一次网络往返 */
const BREAKER_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 10 * 60_000;
let failures = 0;
let disabledUntil = 0;

export function readNotifyConfig(): WecomNotifyConfig | null {
  const corpId = process.env.WECOM_CORP_ID?.trim();
  const secret = process.env.WECOM_SECRET?.trim();
  const agentId = process.env.WECOM_AGENT_ID?.trim();
  if (!corpId || !secret || !agentId) return null;
  return { corpId, secret, agentId };
}

export function readWebhook(): string | null {
  const url = process.env.WECOM_WEBHOOK?.trim();
  if (!url) return null;
  // 只接受企业微信官方的机器人地址，避免把消息发到别处
  if (!/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\w-]+$/.test(url)) {
    console.warn('[wecom-notify] WECOM_WEBHOOK 格式不对，已忽略');
    return null;
  }
  return url;
}

/** 仅供参考/自检 */
export function resetTokenCache(): void {
  cache = null;
}

export function resetNotifyBreaker(): void {
  failures = 0;
  disabledUntil = 0;
}

function breakerOpen(): boolean {
  if (disabledUntil === 0) return false;
  if (Date.now() < disabledUntil) return true;
  // 冷却结束，再给一次机会
  disabledUntil = 0;
  failures = 0;
  return false;
}

function recordFailure(): void {
  failures += 1;
  if (failures >= BREAKER_THRESHOLD) {
    disabledUntil = Date.now() + BREAKER_COOLDOWN_MS;
    console.warn('[wecom-notify] 连续发送失败，暂停通知 10 分钟');
  }
}

function recordSuccess(): void {
  failures = 0;
  disabledUntil = 0;
}

/**
 * 取 access_token（带缓存）。
 *
 * 企业微信的 token 有效期 7200 秒，但**每个应用每天调用 gettoken 有次数限制**，
 * 所以必须缓存，不能每条消息都取。
 */
export async function getAccessToken(config: WecomNotifyConfig): Promise<string | null> {
  const key = `${config.corpId}:${config.agentId}`;
  if (cache && cache.key === key && cache.expiresAt > Date.now() + TOKEN_SAFETY_MS) {
    return cache.token;
  }

  try {
    const url =
      `${API_BASE}/gettoken?corpid=${encodeURIComponent(config.corpId)}` +
      `&corpsecret=${encodeURIComponent(config.secret)}`;
    const res = await fetch(url);
    const data = (await res.json()) as {
      errcode?: number;
      errmsg?: string;
      access_token?: string;
      expires_in?: number;
    };

    if (data.errcode || !data.access_token) {
      console.warn(`[wecom-notify] 取 token 失败：${data.errcode} ${data.errmsg ?? ''}`);
      return null;
    }

    const ttl = (data.expires_in ?? 7200) * 1000;
    cache = { token: data.access_token, expiresAt: Date.now() + ttl, key };
    return data.access_token;
  } catch (err) {
    console.warn(
      `[wecom-notify] 取 token 异常：${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

export type SendResult = { ok: boolean; error?: string };

/**
 * 发一条文本消息给指定成员。
 *
 * 失败一律只告警不抛：通知是附加价值，不能因为企业微信挂了
 * 把已经成功的抓取标记成失败。
 */
export async function sendText(
  config: WecomNotifyConfig,
  toUser: string,
  content: string,
  options: { retryOnTokenError?: boolean } = {},
): Promise<SendResult> {
  const token = await getAccessToken(config);
  if (!token) return { ok: false, error: '拿不到 access_token' };

  try {
    const res = await fetch(`${API_BASE}/message/send?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        touser: toUser,
        msgtype: 'text',
        agentid: Number(config.agentId),
        text: { content },
        // 0 = 允许在微信插件里显示
        safe: 0,
      }),
    });

    const data = (await res.json()) as { errcode?: number; errmsg?: string; invaliduser?: string };

    // 42001 token 过期 / 40014 非法 token：清缓存重试一次
    if ((data.errcode === 42001 || data.errcode === 40014) && options.retryOnTokenError !== false) {
      console.warn(`[wecom-notify] token 失效（${data.errcode}），清缓存重试`);
      cache = null;
      return sendText(config, toUser, content, { retryOnTokenError: false });
    }

    if (data.errcode) {
      // 60020 是最常见的一个：服务器 IP 不在「企业可信IP」里
      const hint =
        data.errcode === 60020
          ? '（需要在企业微信后台把本机公网出口 IP 加进「企业可信IP」）'
          : '';
      const error = `${data.errcode} ${data.errmsg ?? ''}${hint}`;
      console.warn(`[wecom-notify] 发送失败：${error}`);
      return { ok: false, error };
    }

    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn(`[wecom-notify] 发送异常：${error}`);
    return { ok: false, error };
  }
}

/**
 * 通过群机器人 webhook 发一条文本。
 *
 * 群机器人不受「企业可信IP」限制 —— 这是动态 IP 环境下唯一能用的主动通道。
 * 限制：只能发到群里（不能私聊），每分钟 20 条。
 */
export async function sendWebhook(webhookUrl: string, content: string): Promise<SendResult> {
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msgtype: 'text', text: { content } }),
    });

    const data = (await res.json()) as { errcode?: number; errmsg?: string };
    if (data.errcode) {
      const error = `${data.errcode} ${data.errmsg ?? ''}`;
      console.warn(`[wecom-notify] webhook 发送失败：${error}`);
      return { ok: false, error };
    }
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn(`[wecom-notify] webhook 异常：${error}`);
    return { ok: false, error };
  }
}

export type NotifyChannel = 'webhook' | 'app' | 'none';

/** 当前会走哪个通道（用于启动时打印一行，省得猜） */
export function notifyChannel(): NotifyChannel {
  if (readWebhook()) return 'webhook';
  if (readNotifyConfig()) return 'app';
  return 'none';
}

/**
 * 统一的"发一条通知"入口。
 *
 * 通道优先级：群机器人 > 应用消息。
 * 理由：webhook 不依赖固定出口 IP，动态 IP 环境下只有它能长期工作。
 *
 * @param toUser 应用消息的接收人（webhook 不需要，传 null 也能发）
 */
export async function notifyUser(toUser: string | null, content: string): Promise<SendResult> {
  if (breakerOpen()) return { ok: false, error: '通知已暂停（连续失败）' };

  const webhook = readWebhook();
  if (webhook) {
    const result = await sendWebhook(webhook, content);
    if (result.ok) recordSuccess();
    else recordFailure();
    return result;
  }

  const config = readNotifyConfig();
  if (!config) return { ok: false, error: '没有可用的通知通道' };
  if (!toUser) return { ok: false, error: '应用消息需要接收人' };

  const result = await sendText(config, toUser, content);
  if (result.ok) recordSuccess();
  else recordFailure();
  return result;
}

/** 抓取完成后的通知文案 */
export function buildDoneMessage(options: {
  title: string | null;
  wordCount: number;
  imageCount: number;
  warnings: string[];
  url: string | null;
}): string {
  const title = (options.title ?? options.url ?? '（无标题）').slice(0, 60);
  const lines = [`✅ 已存好：${title}`, `${options.wordCount} 字 / ${options.imageCount} 张图`];
  if (options.warnings.length > 0) {
    lines.push(`⚠ ${options.warnings.slice(0, 2).join('；').slice(0, 120)}`);
  }
  return lines.join('\n');
}

/** 抓取失败后的通知文案 */
export function buildFailMessage(error: string | null, url: string | null): string {
  const reason = (error ?? '未知原因').slice(0, 150);
  return [`⚠ 没抓到正文：${reason}`, '链接已经存下来了，可以在列表里点重试。', url ?? '']
    .filter(Boolean)
    .join('\n');
}
