/**
 * 企业微信（WeCom）自建应用的消息加解密与解析
 *
 * 为什么这块必须单独写、单独测：
 * 企业微信的接收消息**强制加密**——连接入校验用的 echostr 都是密文。
 * 而加密格式里没有版本号、没有长度前缀，全靠约定的字节布局：
 *
 *   random(16) + msg_len(4, 大端) + msg + receiveid
 *   整体做 PKCS#7 填充（块长 32）后 AES-256-CBC
 *
 * 偏移错一个字节，解出来就是一段乱码，接口只会回 400 而不说原因。
 * 所以这里全是纯函数 + 逐字节断言。
 */
import { createDecipheriv, createCipheriv, createHash, randomBytes } from 'node:crypto';
import * as cheerio from 'cheerio';

/** 企业微信的块长是 32（不是 AES 的 16），填充分支要按 32 算 */
const BLOCK_SIZE = 32;

export type AesKeyMaterial = {
  key: Buffer;
  iv: Buffer;
};

/**
 * EncodingAESKey（43 位 base64，无填充）→ 32 字节密钥 + IV（取前 16 字节）。
 */
export function deriveAesKey(encodingAesKey: string): AesKeyMaterial | null {
  const raw = (encodingAesKey ?? '').trim();
  if (raw.length !== 43) return null;
  try {
    const key = Buffer.from(`${raw}=`, 'base64');
    if (key.length !== 32) return null;
    return { key, iv: key.subarray(0, 16) };
  } catch {
    return null;
  }
}

/** PKCS#7 填充到 32 的倍数 */
function pad(buf: Buffer): Buffer {
  const padLen = BLOCK_SIZE - (buf.length % BLOCK_SIZE);
  const padByte = padLen === BLOCK_SIZE ? BLOCK_SIZE : padLen;
  return Buffer.concat([buf, Buffer.alloc(padByte, padByte)]);
}

function unpad(buf: Buffer): Buffer | null {
  if (buf.length === 0) return null;
  const padByte = buf[buf.length - 1] as number;
  if (padByte < 1 || padByte > BLOCK_SIZE) return null;
  if (padByte > buf.length) return null;
  // 校验填充内容一致性：能挡掉"密钥不对但恰好解出数据"的情况
  for (let i = buf.length - padByte; i < buf.length; i += 1) {
    if (buf[i] !== padByte) return null;
  }
  return buf.subarray(0, buf.length - padByte);
}

export type DecryptResult = {
  message: string;
  /** 企业微信这里是 corpid；公众号是 appid。用来校验来源 */
  receiveId: string;
};

/**
 * 解密企业微信推过来的密文
 *
 * 注意：**解密本身不提供完整性认证**。
 * AES-CBC 没有 MAC，改动密文的中间块只会让那一段变成乱码，
 * 填充依然可能合法，于是"解出来一段垃圾但看上去成功"。
 *
 * 真正的认证靠 msg_signature（对密文做 sha1）。
 * 所以调用方**必须**先 verifySignature 再 decryptMessage，
 * 顺序不能反，也不能只做其中一个。
 */
export function decryptMessage(encrypted: string, material: AesKeyMaterial): DecryptResult | null {
  try {
    const cipherBuf = Buffer.from(encrypted, 'base64');
    const decipher = createDecipheriv('aes-256-cbc', material.key, material.iv);
    // 自己处理填充：node 的自动去填充按 16 字节块算，和这里的 32 不一致
    decipher.setAutoPadding(false);
    const plain = unpad(Buffer.concat([decipher.update(cipherBuf), decipher.final()]));
    if (!plain || plain.length < 20) return null;

    const msgLen = plain.readUInt32BE(16);
    if (msgLen < 0 || 20 + msgLen > plain.length) return null;

    const message = plain.subarray(20, 20 + msgLen).toString('utf8');
    const receiveId = plain.subarray(20 + msgLen).toString('utf8');
    return { message, receiveId };
  } catch {
    return null;
  }
}

/** 加密要回给企业微信的明文（被动回复） */
export function encryptMessage(
  message: string,
  receiveId: string,
  material: AesKeyMaterial,
): string {
  const msgBuf = Buffer.from(message, 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(msgBuf.length, 0);

  const raw = Buffer.concat([randomBytes(16), lenBuf, msgBuf, Buffer.from(receiveId, 'utf8')]);
  const cipher = createCipheriv('aes-256-cbc', material.key, material.iv);
  cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(pad(raw)), cipher.final()]);
  return encrypted.toString('base64');
}

/**
 * 签名。
 *
 * 企业微信的 msg_signature = sha1(sort(token, timestamp, nonce, encrypt))
 * 注意密文也参与排序——漏掉它会导致"签名永远不对"。
 */
export function computeSignature(parts: string[]): string {
  const sorted = [...parts].sort();
  return createHash('sha1').update(sorted.join('')).digest('hex');
}

export function verifySignature(
  token: string,
  timestamp: string,
  nonce: string,
  encrypt: string,
  signature: string,
): boolean {
  const expected = computeSignature([token, timestamp, nonce, encrypt]);
  return timingSafeEqual(expected, signature);
}

/** 常数时间比较，避免按字符提前返回（虽然这里不是敏感场景，习惯保持一致） */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ── 消息解析 ───────────────────────────────────────── */

export type WecomMessage = {
  msgType: string;
  fromUser: string;
  toUser: string;
  createTime: number;
  msgId: string | null;
  /** text 消息的正文 */
  content: string | null;
  /** link / news 消息的链接 */
  url: string | null;
  title: string | null;
  description: string | null;
  /**
   * event 消息的事件名（enter_agent / subscribe / change_contact …）。
   *
   * 系统事件不是用户"发来"的内容：邀请加入企业、进入应用都会推一条。
   * 对这些回「不支持该类型」是噪音，应该单独处理。
   */
  event: string | null;
  /** 原始 XML，出问题时能看看到底收到了什么 */
  raw: string;
};

function textOf($: cheerio.CheerioAPI, name: string): string | null {
  const node = $(name).first();
  if (node.length === 0) return null;
  const value = node.text().trim();
  return value.length > 0 ? value : null;
}

/**
 * 解析解密后的 XML。
 *
 * 企业微信的消息类型比公众号多，这里只挑我们关心的字段；
 * 认不出的类型也返回一个对象（msgType 保留原值），让上层能回一句
 * "收到 xxx 类型但暂时不支持" —— 比静默失败好诊断。
 */
export function parseMessage(xml: string): WecomMessage | null {
  if (!xml || !xml.includes('<xml')) return null;

  const $ = cheerio.load(xml, { xmlMode: true });

  const msgType = textOf($, 'MsgType') ?? 'unknown';
  const url =
    textOf($, 'Url') ??
    // 图文消息（news）是多条，取第一条
    textOf($, 'Articles > item > Url') ??
    null;

  const msgId = textOf($, 'MsgId');

  return {
    msgType,
    fromUser: textOf($, 'FromUserName') ?? '',
    toUser: textOf($, 'ToUserName') ?? '',
    createTime: Number(textOf($, 'CreateTime') ?? 0),
    msgId,
    content: textOf($, 'Content'),
    url,
    title: textOf($, 'Title'),
    description: textOf($, 'Description'),
    event: textOf($, 'Event'),
    raw: xml,
  };
}

/** 被动回复：文本消息 */
export function buildTextReply(toUser: string, fromUser: string, content: string): string {
  return [
    '<xml>',
    `<ToUserName><![CDATA[${toUser}]]></ToUserName>`,
    `<FromUserName><![CDATA[${fromUser}]]></FromUserName>`,
    `<CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime>`,
    '<MsgType><![CDATA[text]]></MsgType>',
    `<Content><![CDATA[${content.replace(/]]>/g, ']]&gt;')}]]></Content>`,
    '</xml>',
  ].join('');
}

/** 外面再包一层加密信封（企业微信要求） */
export function buildEncryptedEnvelope(
  encrypt: string,
  signature: string,
  timestamp: string,
  nonce: string,
): string {
  return [
    '<xml>',
    `<Encrypt><![CDATA[${encrypt}]]></Encrypt>`,
    `<MsgSignature><![CDATA[${signature}]]></MsgSignature>`,
    `<TimeStamp>${timestamp}</TimeStamp>`,
    `<Nonce><![CDATA[${nonce}]]></Nonce>`,
    '</xml>',
  ].join('');
}
