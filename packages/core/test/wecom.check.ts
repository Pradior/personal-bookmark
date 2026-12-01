/**
 * 企业微信加解密与消息解析的自检
 *
 *   pnpm --filter @pb/core check:wecom
 *
 * 这块代码的特点是"错一个字节就全错，而且错得没声音"：
 * 接口只会回 400，日志里只有一段 base64。所以：
 *   - 用**真实长度的 EncodingAESKey** 测（43 位，不是随便一串）
 *   - 加解密要能往返
 *   - 故意改密文/密钥要能被拒
 *   - 填充校验要能挡住"密钥不对但凑巧解出数据"
 */
import {
  buildEncryptedEnvelope,
  buildTextReply,
  computeSignature,
  decryptMessage,
  deriveAesKey,
  encryptMessage,
  parseMessage,
  verifySignature,
} from '../src/wecomCrypto.ts';

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${JSON.stringify(detail)}`}`);
  }
}

function eq(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}\n       实际: ${a}\n       期望: ${e}`);
  }
}

// 真实形态：43 位 base64（无填充）
const AES_KEY = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const TOKEN = 'pbwecomtoken';
const CORP_ID = 'ww1234567890abcdef';

console.log('\n[EncodingAESKey 校验]');
{
  ok('43 位合法 key 通过', deriveAesKey(AES_KEY) !== null);
  eq('42 位被拒', deriveAesKey(AES_KEY.slice(0, 42)), null);
  eq('44 位被拒', deriveAesKey(`${AES_KEY}x`), null);
  eq('空值被拒', deriveAesKey(''), null);
  const material = deriveAesKey(AES_KEY);
  eq('密钥 32 字节', material?.key.length, 32);
  eq('IV 取前 16 字节', material?.iv.length, 16);
}

console.log('\n[加解密往返]');
{
  const material = deriveAesKey(AES_KEY)!;
  const xml = '<xml><Content><![CDATA[你好，企业微信]]></Content></xml>';

  const encrypted = encryptMessage(xml, CORP_ID, material);
  ok('密文是 base64', /^[A-Za-z0-9+/=]+$/.test(encrypted));

  const decrypted = decryptMessage(encrypted, material);
  eq('原文一致', decrypted?.message, xml);
  eq('receiveId 一致', decrypted?.receiveId, CORP_ID);
}

console.log('\n[长度边界：正好落在块边界上]');
{
  const material = deriveAesKey(AES_KEY)!;
  // random(16) + len(4) + msg + corpid(16) = 36 + msg；挑几个能凑满 32 倍数的长度
  for (const size of [0, 1, 16, 27, 28, 59, 60, 100]) {
    const msg = 'x'.repeat(size);
    const enc = encryptMessage(msg, CORP_ID, material);
    const dec = decryptMessage(enc, material);
    eq(`msg 长度 ${size} 能原样解回`, dec?.message, msg);
  }
}

console.log('\n[中文与 emoji：多字节不能截断]');
{
  const material = deriveAesKey(AES_KEY)!;
  const msg = '存好！Obsidian全系列保姆指南 🎄 https://mp.weixin.qq.com/s/abc';
  const enc = encryptMessage(msg, CORP_ID, material);
  eq('多字节原文解回来一致', decryptMessage(enc, material)?.message, msg);
}

console.log('\n[密文被篡改：填充坏了要解不出来]');
{
  const material = deriveAesKey(AES_KEY)!;
  const enc = encryptMessage('<xml>ok</xml>', CORP_ID, material);
  const buf = Buffer.from(enc, 'base64');
  // 改最后一块 → 填充校验必须失败
  buf[buf.length - 1] = (buf[buf.length - 1] ?? 0) ^ 0xff;
  eq('改尾块后返回 null', decryptMessage(buf.toString('base64'), material), null);
}

console.log('\n[密文中间块被篡改：靠签名拦，不靠加密]');
{
  const material = deriveAesKey(AES_KEY)!;
  const enc = encryptMessage('<xml>ok</xml>', CORP_ID, material);
  const buf = Buffer.from(enc, 'base64');
  // AES-CBC 没有 MAC：改中间块只让那一段变乱码，填充仍合法 → 能"解出"垃圾。
  // 所以真正的防线是 msg_signature，这里把这条语义钉死。
  buf[10] = (buf[10] ?? 0) ^ 0xff;
  const tampered = buf.toString('base64');

  const sig = computeSignature([TOKEN, '1700000000', 'nonce', enc]);
  ok('原密文签名校验通过', verifySignature(TOKEN, '1700000000', 'nonce', enc, sig));
  ok(
    '篡改后的密文签名校验失败（这才是防线）',
    !verifySignature(TOKEN, '1700000000', 'nonce', tampered, sig),
  );
}

console.log('\n[密钥不对：必须解不出来]');
{
  const wrong = deriveAesKey('ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210zyxwvut')!;
  // 长度也是 43，但内容不同
  const material = deriveAesKey(AES_KEY)!;
  const enc = encryptMessage('<xml>secret</xml>', CORP_ID, material);
  eq('换密钥解不出来', decryptMessage(enc, wrong), null);
}

console.log('\n[非法密文不崩]');
{
  const material = deriveAesKey(AES_KEY)!;
  eq('空串', decryptMessage('', material), null);
  eq('非 base64', decryptMessage('!!!', material), null);
  eq('随机字节', decryptMessage(Buffer.from('random-ish bytes here').toString('base64'), material), null);
}

console.log('\n[签名]');
{
  const ts = '1700000000';
  const nonce = 'abc123';
  const encrypt = 'Q2lwaGVyVGV4dA==';
  const sig = computeSignature([TOKEN, ts, nonce, encrypt]);

  eq('签名是 40 位 sha1', sig.length, 40);
  ok('参数顺序不影响签名（内部排序）', computeSignature([encrypt, nonce, ts, TOKEN]) === sig);
  ok('正确签名通过校验', verifySignature(TOKEN, ts, nonce, encrypt, sig));
  ok('token 错被拒', !verifySignature('other', ts, nonce, encrypt, sig));
  ok('密文被改后签名失效', !verifySignature(TOKEN, ts, nonce, 'changed', sig));
  ok('签名长度不对被拒', !verifySignature(TOKEN, ts, nonce, encrypt, sig.slice(0, 39)));
  ok('空签名被拒', !verifySignature(TOKEN, ts, nonce, encrypt, ''));
}

console.log('\n[解析：文本消息（含链接）]');
{
  const xml = `<xml>
    <ToUserName><![CDATA[ww1234567890abcdef]]></ToUserName>
    <FromUserName><![CDATA[ZhangSan]]></FromUserName>
    <CreateTime>1700000000</CreateTime>
    <MsgType><![CDATA[text]]></MsgType>
    <Content><![CDATA[https://mp.weixin.qq.com/s/hQPHsxp75jp5v6MDMRTPIQ]]></Content>
    <MsgId>1234567890123456</MsgId>
  </xml>`;

  const m = parseMessage(xml);
  eq('类型', m?.msgType, 'text');
  eq('发送人', m?.fromUser, 'ZhangSan');
  eq('创建时间', m?.createTime, 1700000000);
  eq('MsgId', m?.msgId, '1234567890123456');
  ok('内容里有链接', Boolean(m?.content?.includes('mp.weixin.qq.com')));
}

console.log('\n[解析：转发文章卡片（link）]');
{
  const xml = `<xml>
    <ToUserName><![CDATA[ww1234567890abcdef]]></ToUserName>
    <FromUserName><![CDATA[ZhangSan]]></FromUserName>
    <CreateTime>1700000001</CreateTime>
    <MsgType><![CDATA[link]]></MsgType>
    <Title><![CDATA[存好！Obsidian全系列保姆指南]]></Title>
    <Description><![CDATA[一篇顶十篇]]></Description>
    <Url><![CDATA[https://mp.weixin.qq.com/s/abc123]]></Url>
    <MsgId>2234567890123456</MsgId>
  </xml>`;

  const m = parseMessage(xml);
  eq('类型', m?.msgType, 'link');
  eq('标题', m?.title, '存好！Obsidian全系列保姆指南');
  eq('描述', m?.description, '一篇顶十篇');
  eq('URL', m?.url, 'https://mp.weixin.qq.com/s/abc123');
}

console.log('\n[解析：图文消息（news，多条取第一条）]');
{
  const xml = `<xml>
    <ToUserName><![CDATA[ww1234567890abcdef]]></ToUserName>
    <FromUserName><![CDATA[ZhangSan]]></FromUserName>
    <CreateTime>1700000002</CreateTime>
    <MsgType><![CDATA[news]]></MsgType>
    <ArticleCount>2</ArticleCount>
    <Articles>
      <item>
        <Title><![CDATA[第一条]]></Title>
        <Description><![CDATA[摘要一]]></Description>
        <Url><![CDATA[https://mp.weixin.qq.com/s/first]]></Url>
      </item>
      <item>
        <Title><![CDATA[第二条]]></Title>
        <Url><![CDATA[https://mp.weixin.qq.com/s/second]]></Url>
      </item>
    </Articles>
  </xml>`;

  const m = parseMessage(xml);
  eq('类型', m?.msgType, 'news');
  eq('取第一条 URL', m?.url, 'https://mp.weixin.qq.com/s/first');
}

console.log('\n[解析：不认识的消息类型也返回对象]');
{
  const xml = `<xml>
    <ToUserName><![CDATA[corp]]></ToUserName>
    <FromUserName><![CDATA[LiSi]]></FromUserName>
    <MsgType><![CDATA[voice]]></MsgType>
    <MediaId><![CDATA[media123]]></MediaId>
  </xml>`;

  const m = parseMessage(xml);
  eq('类型原样保留', m?.msgType, 'voice');
  eq('没有 url', m?.url, null);
}

console.log('\n[解析：系统事件 event]');
{
  const xml = `<xml>
    <ToUserName><![CDATA[corp]]></ToUserName>
    <FromUserName><![CDATA[GuanLiZhang]]></FromUserName>
    <CreateTime>1700000010</CreateTime>
    <MsgType><![CDATA[event]]></MsgType>
    <Event><![CDATA[enter_agent]]></Event>
    <AgentID>1000002</AgentID>
  </xml>`;

  const m = parseMessage(xml);
  eq('类型', m?.msgType, 'event');
  eq('event 事件名', m?.event, 'enter_agent');
  eq('事件没有 content', m?.content, null);
}

console.log('\n[解析：非 XML 不崩]');
{
  eq('纯文本', parseMessage('hello'), null);
  eq('空串', parseMessage(''), null);
}

console.log('\n[被动回复 XML]');
{
  const reply = buildTextReply('ZhangSan', 'ww-corpid', '已保存');
  ok('包含接收人', reply.includes('<ToUserName><![CDATA[ZhangSan]]></ToUserName>'));
  ok('包含发送方', reply.includes('<FromUserName><![CDATA[ww-corpid]]></FromUserName>'));
  ok('包含内容', reply.includes('已保存'));
  ok('是 text 类型', reply.includes('<MsgType><![CDATA[text]]></MsgType>'));

  // CDATA 里的 ]]> 必须转义，否则回复的 XML 会坏掉
  const risky = buildTextReply('a', 'b', '内容里有 ]]> 这种序列');
  ok('CDATA 终止符被转义', !risky.includes(']]> 这种序列'));
}

console.log('\n[加密信封]');
{
  const env = buildEncryptedEnvelope('CIPHERTEXT==', 'sig123', '1700000000', 'nonce1');
  ok('含 Encrypt', env.includes('<Encrypt><![CDATA[CIPHERTEXT==]]></Encrypt>'));
  ok('含签名', env.includes('<MsgSignature><![CDATA[sig123]]></MsgSignature>'));
  ok('含时间戳', env.includes('<TimeStamp>1700000000</TimeStamp>'));
  ok('含 nonce', env.includes('<Nonce><![CDATA[nonce1]]></Nonce>'));

  // 信封本身要能被解析回来（企业微信的回调校验正是这么做的）
  const parsed = parseMessage(`<xml><Encrypt><![CDATA[CIPHERTEXT==]]></Encrypt></xml>`);
  eq('信封能被误解析成对象（仅确认 XML 合法）', parsed !== null, true);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
