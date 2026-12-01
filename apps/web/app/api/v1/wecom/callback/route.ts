import { NextResponse, type NextRequest } from 'next/server';
import {
  buildEncryptedEnvelope,
  buildTextReply,
  computeSignature,
  decryptMessage,
  deriveAesKey,
  encryptMessage,
  parseMessage,
  verifySignature,
  type AesKeyMaterial,
} from '@pb/core/wecomCrypto';
import { detectQuickInput } from '@pb/core';
import { getDb, item } from '@pb/db';
import { saveLinkCapture } from '@/lib/captureSave';
import { countWords, notePreview, textToHtml, titleFromText } from '@/lib/noteText';
import { readCallbackParams } from '@/lib/wecomQuery';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 企业微信自建应用：接收消息
 *
 * 为什么用企业微信而不是公众号：不用注册公众号，个人也能开通自建应用，
 * 而且消息加密是**强制**的。
 *
 * 两个必须理解的点：
 *
 * 1. **顺序不能反**：先校验 msg_signature，再解密。
 *    AES-CBC 不带 MAC，只解密不验签等于接受任何伪造请求。
 *
 * 2. **5 秒内必须响应**。企业微信超时会重试三次，用户看到"应用无响应"。
 *    所以这里只做"入库 + 入队"（毫秒级），抓取交给 worker 异步做。
 */

type WecomConfig = {
  token: string;
  aesKey: string;
  corpId: string;
};

function readConfig(): WecomConfig | null {
  const token = process.env.WECOM_TOKEN?.trim();
  const aesKey = process.env.WECOM_AES_KEY?.trim();
  const corpId = process.env.WECOM_CORP_ID?.trim();
  if (!token || !aesKey || !corpId) return null;
  return { token, aesKey, corpId };
}

/** 企业微信回调的 XML 里只关心 Encrypt */
function extractEncrypt(xml: string): string | null {
  const match = xml.match(/<Encrypt><!\[CDATA\[([\s\S]*?)\]\]><\/Encrypt>/);
  return match?.[1] ?? null;
}

/** GET：配置「接收消息服务器」时的接入校验 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const config = readConfig();
  if (!config) {
    console.warn('[wecom] 收到接入校验，但 WECOM_* 还没配好（返回 503）');
    return new NextResponse('wecom bot not configured', { status: 503 });
  }

  // 用原始 query 解析：避免 `+` 被当成空格导致签名对不上（见 lib/wecomQuery）
  const { signature, timestamp, nonce, echostr } = readCallbackParams(req);

  // 接入阶段最高频的失败原因就是参数没到齐，先把事实打出来
  console.log(
    `[wecom] 接入校验请求：token=${timestamp ? '有' : '无'} ` +
      `echostr=${echostr.length}字符 signature=${signature ? `${signature.slice(0, 8)}…` : '缺失'}`,
  );

  const material = deriveAesKey(config.aesKey);
  if (!material) {
    console.warn('[wecom] WECOM_AES_KEY 不是合法的 43 位 EncodingAESKey');
    return new NextResponse('bad aes key', { status: 500 });
  }

  if (!echostr) {
    console.warn('[wecom] 请求里没有 echostr —— URL 可能配错了路径');
    return new NextResponse('missing echostr', { status: 400 });
  }

  const expected = computeSignature([config.token, timestamp, nonce, echostr]);
  if (!verifySignature(config.token, timestamp, nonce, echostr, signature)) {
    console.warn(
      `[wecom] 接入校验签名不匹配：收到 ${signature.slice(0, 12)}…，` +
        `期望 ${expected.slice(0, 12)}… —— 多半是 WECOM_TOKEN 与后台填的不一致`,
    );
    return new NextResponse('invalid signature', { status: 403 });
  }

  // echostr 是密文，解密后要**原样明文**返回，企业微信才认为校验通过
  const decrypted = decryptMessage(echostr, material);
  if (!decrypted) {
    console.warn('[wecom] echostr 解密失败，检查 WECOM_AES_KEY');
    return new NextResponse('decrypt failed', { status: 400 });
  }

  if (decrypted.receiveId !== config.corpId) {
    console.warn(
      `[wecom] receiveId 不匹配：收到 ${decrypted.receiveId}，期望 ${config.corpId}`,
    );
    return new NextResponse('corpid mismatch', { status: 403 });
  }

  console.log('[wecom] 接入校验通过 ✅');
  return new NextResponse(decrypted.message, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

/** POST：接收消息 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const config = readConfig();
  if (!config) return new NextResponse('wecom bot not configured', { status: 503 });

  const material = deriveAesKey(config.aesKey);
  if (!material) return new NextResponse('bad aes key', { status: 500 });

  const xml = await req.text();
  const encrypt = extractEncrypt(xml);
  if (!encrypt) {
    console.warn('[wecom] 回调体里没有 Encrypt');
    return new NextResponse('no encrypt', { status: 400 });
  }

  const { signature, timestamp, nonce } = readCallbackParams(req);

  // 1) 先验签（防线在这里，不在解密）
  if (!verifySignature(config.token, timestamp, nonce, encrypt, signature)) {
    console.warn('[wecom] 消息签名不匹配，丢弃');
    return new NextResponse('invalid signature', { status: 403 });
  }

  // 2) 再解密
  const decrypted = decryptMessage(encrypt, material);
  if (!decrypted) {
    console.warn('[wecom] 消息解密失败');
    return new NextResponse('decrypt failed', { status: 400 });
  }

  const message = parseMessage(decrypted.message);
  if (!message) {
    return reply(config, material, { timestamp, nonce, toUser: '', content: '消息解析失败' }, decrypted.receiveId);
  }

  // 这行日志是接入阶段最重要的东西：企业微信到底发来了什么。
  // 必须带 content —— 转发卡片有可能被转成纯文本，光看 type 分不出来。
  console.log(
    `[wecom] 收到 type=${message.msgType}${message.event ? ` event=${message.event}` : ''} ` +
      `from=${message.fromUser} url=${message.url ?? '-'} ` +
      `title=${(message.title ?? '-').slice(0, 40)} ` +
      `content=${JSON.stringify((message.content ?? '').slice(0, 200))}`,
  );

  let content: string | null;
  try {
    content = await handleMessage(message, message.fromUser || null);
  } catch (err) {
    console.error('[wecom] 处理失败', err);
    content = `保存失败：${err instanceof Error ? err.message : '未知错误'}`;
  }

  // 不需要回复（比如系统事件）时直接回 success，避免在聊天里刷无效气泡
  if (content === null) {
    return new NextResponse('success', {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  // 把回复也打出来：用户看到的和我处理的是不是一回事，一眼能对
  console.log(`[wecom] 处理完成，回复=${JSON.stringify(content.slice(0, 100))}`);

  return reply(
    config,
    material,
    { timestamp, nonce, toUser: message.fromUser, content },
    decrypted.receiveId,
  );
}

/**
 * 消息 → 存下来的东西，返回给用户的回复文案。
 *
 * 文案要让用户在聊天里**立刻看到结果**，否则转发完不知道成没成。
 */
async function handleMessage(
  message: {
    msgType: string;
    content: string | null;
    url: string | null;
    title: string | null;
    description: string | null;
    event: string | null;
  },
  fromUser: string | null,
): Promise<string | null> {
  /**
   * 系统事件：邀请加入企业、进入应用、通讯录变更都会推一条。
   * 这些不是"用户发来的内容"，回「不支持该类型」只是噪音。
   *
   * 只对"进入应用"和"关注"给一句用法提示，其它一律不回复。
   */
  if (message.msgType === 'event') {
    if (message.event === 'enter_agent' || message.event === 'subscribe') {
      return [
        '我是个人bookmark的收集助手。',
        '用法：把文章的「复制链接」发给我，或者直接转发文章。',
        '发一段没有链接的文字，会存成速记。',
      ].join('\n');
    }
    return null;
  }

  // 转发的文章卡片
  if (message.msgType === 'link' || message.msgType === 'news') {
    if (!message.url) return '收到卡片但没带链接，没法保存';
    const saved = await saveLinkCapture({
      raw: message.url,
      client: 'wecom',
      hint: {
        title: message.title ?? undefined,
        excerpt: message.description ?? undefined,
      },
      // 记下发消息的人：抓完后 worker 要主动回一条结果给他
      metaExtra: { wecomFromUser: fromUser ?? undefined },
    });
    return saved.duplicate
      ? '这篇已经收藏过了，没有重复保存'
      : `已保存：${(message.title ?? message.url).slice(0, 40)}\n正在抓取正文…`;
  }

  // 文字消息：可能是链接，也可能是随手记
  if (message.msgType === 'text') {
    const detected = detectQuickInput(message.content ?? '');
    if (detected.kind === 'empty') return '消息是空的，没存';

    if (detected.kind === 'link') {
      const saved = await saveLinkCapture({
        raw: detected.url,
        client: 'wecom',
        hint: detected.rest ? { excerpt: detected.rest.slice(0, 200) } : undefined,
        metaExtra: { wecomFromUser: fromUser ?? undefined },
      });
      return saved.duplicate
        ? '这个链接已经收藏过了'
        : '已保存，正在抓取正文，抓好后可在「收件箱」看到。';
    }

    if (detected.text.length > 100_000) return '文字太长（上限 10 万字），没存';

    const db = getDb();
    const [note] = await db.insert(item).values({
      type: 'note',
      source: 'manual',
      status: 'inbox',
      url: null,
      canonicalUrl: null,
      title: titleFromText(detected.text),
      excerpt: notePreview(detected.text),
      contentHtml: textToHtml(detected.text),
      contentText: detected.text,
      wordCount: countWords(detected.text),
      fetchState: 'done',
      fetchedAt: new Date(),
      meta: { client: 'wecom', wecomFromUser: fromUser ?? undefined },
    }).returning({ id: item.id });

    console.log(`[wecom] 已存为速记 ${note?.id ?? '(未返回 id)'}，${detected.text.length} 字`);
    // 加一句提示：转发卡片如果被转成纯文本，用户以为存了文章，其实只存了标题
    return '已存为速记 ✓（想存文章的话，复制链接直接发我）';
  }

  // 其它类型先明确说不支持，别静默失败
  return `收到「${message.msgType}」类型，暂时只支持文字和文章卡片`;
}

/** 被动回复：明文 XML 再包一层加密信封 */
function reply(
  config: WecomConfig,
  material: AesKeyMaterial,
  options: { timestamp: string; nonce: string; toUser: string; content: string },
  receiveId: string,
): NextResponse {
  const plain = buildTextReply(options.toUser, config.corpId, options.content);
  const encrypted = encryptMessage(plain, receiveId || config.corpId, material);
  const signature = computeSignature([config.token, options.timestamp, options.nonce, encrypted]);
  const envelope = buildEncryptedEnvelope(encrypted, signature, options.timestamp, options.nonce);

  return new NextResponse(envelope, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
}
