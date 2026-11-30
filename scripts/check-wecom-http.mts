/**
 * 企业微信接入校验的端到端自检（打真实 HTTP，不 mock）
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-wecom-http.mts http://127.0.0.1:3111
 *
 * 为什么值得单独跑一遍：单元测试证明的是"加密和解密互逆"，
 * 而这里证明的是**路由接线对不对** —— 参数名（msg_signature / echostr）、
 * 明文返回而不是 JSON、环境变量读取、receiveId 校验。
 * 这些接线错误在单元测试里完全看不出来。
 */
import {
  computeSignature,
  deriveAesKey,
  encryptMessage,
} from '../packages/core/src/wecomCrypto.ts';

const base = (process.argv[2] ?? 'http://127.0.0.1:3111').replace(/\/+$/, '');

const TOKEN = process.env.WECOM_TOKEN ?? '';
const AES_KEY = process.env.WECOM_AES_KEY ?? '';
const CORP_ID = process.env.WECOM_CORP_ID ?? '';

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

const material = deriveAesKey(AES_KEY);
if (!material) {
  console.error('需要 WECOM_AES_KEY（43 位）');
  process.exit(1);
}

/** 构造企业微信会发来的那种校验 URL */
function buildUrl(options: {
  echostrPlain: string;
  token?: string;
  corpId?: string;
  timestamp?: string;
  nonce?: string;
  overrideSignature?: string;
}): string {
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  const nonce = options.nonce ?? `n${Math.random().toString(36).slice(2, 10)}`;
  const echostr = encryptMessage(options.echostrPlain, options.corpId ?? CORP_ID, material!);
  const token = options.token ?? TOKEN;
  const signature =
    options.overrideSignature ?? computeSignature([token, timestamp, nonce, echostr]);

  const params = new URLSearchParams({ msg_signature: signature, timestamp, nonce, echostr });
  return `${base}/api/v1/wecom/callback?${params.toString()}`;
}

console.log(`\n[目标] ${base}`);

console.log('\n[正常接入校验：应原样返回明文]');
{
  const plain = 'pb-verify-1234567890';
  const res = await fetch(buildUrl({ echostrPlain: plain }));
  const body = await res.text();
  ok('状态 200', res.status === 200, res.status);
  ok('返回的是明文 echostr', body === plain, body.slice(0, 80));
  ok('content-type 是 text/plain', (res.headers.get('content-type') ?? '').includes('text/plain'));
}

console.log('\n[签名错误：必须 403]');
{
  const res = await fetch(buildUrl({ echostrPlain: 'x', overrideSignature: 'deadbeef'.repeat(5) }));
  ok('状态 403', res.status === 403, res.status);
  const body = await res.text();
  ok('不泄露明文', !body.includes('x'.repeat(1)), body);
}

console.log('\n[token 不对：签名配不上，必须 403]');
{
  const res = await fetch(buildUrl({ echostrPlain: 'x', token: 'wrong-token' }));
  ok('状态 403', res.status === 403, res.status);
}

console.log('\n[receiveId 与企业不符：必须 403]');
{
  // 用别的 corpid 加密 → 解出来 receiveId 不匹配
  const res = await fetch(buildUrl({ echostrPlain: 'x', corpId: 'ww-other-corp-id' }));
  ok('状态 403', res.status === 403, res.status);
}

console.log('\n[中文与 emoji 的 echostr]');
{
  const plain = '校验字符串 🎄 中文也算';
  const res = await fetch(buildUrl({ echostrPlain: plain }));
  const body = await res.text();
  ok('中文原样返回', body === plain, body);
}

console.log('\n[POST 消息：签名不对必须 403（在碰数据库之前就拦下）]');
{
  const xml = '<xml><Encrypt><![CDATA[not-a-real-cipher]]></Encrypt></xml>';
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = 'post-nonce';
  const res = await fetch(
    `${base}/api/v1/wecom/callback?msg_signature=deadbeef&timestamp=${ts}&nonce=${nonce}`,
    { method: 'POST', headers: { 'content-type': 'application/xml' }, body: xml },
  );
  ok('状态 403', res.status === 403, res.status);
}

console.log('\n[POST 消息：没有 Encrypt 字段必须 400]');
{
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = 'post-nonce2';
  const res = await fetch(
    `${base}/api/v1/wecom/callback?msg_signature=x&timestamp=${ts}&nonce=${nonce}`,
    { method: 'POST', headers: { 'content-type': 'application/xml' }, body: '<xml></xml>' },
  );
  ok('状态 400', res.status === 400, res.status);
}

console.log('\n[未启用：没配 WECOM_* 时应 503 而不是崩]');
{
  // 这一项只有在服务端确实没配时才成立，配了的话跳过
  const res = await fetch(`${base}/api/v1/wecom/callback`);
  ok('返回 200/403/503 之一（不 500）', [200, 403, 503].includes(res.status), res.status);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
