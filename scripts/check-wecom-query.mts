/**
 * 企业微信回调参数解析的自检
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-wecom-query.mts
 *
 * 为什么单独测：`+` 在 query 里是"空格"的编码，
 * 而 base64 密文里天然带 `+`。用 searchParams 解析会把 `+` 变成空格，
 * 于是密文少一个字节 → 签名对不上 → 企业微信只显示"回调地址请求不通过"。
 * 这个 bug 完全静默，必须钉住。
 */
import { readCallbackParams, readQueryRaw } from '../apps/web/lib/wecomQuery.ts';

let pass = 0;
let fail = 0;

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

const withQuery = (q: string) => new Request(`https://example.com/api/v1/wecom/callback?${q}`);

console.log('\n[基本解析]');
{
  const req = withQuery('msg_signature=abc&timestamp=123&nonce=x1&echostr=Zm9v');
  const p = readCallbackParams(req);
  eq('signature', p.signature, 'abc');
  eq('timestamp', p.timestamp, '123');
  eq('nonce', p.nonce, 'x1');
  eq('echostr', p.echostr, 'Zm9v');
}

console.log('\n[`+` 必须原样保留，不能变成空格]');
{
  // 未编码的 +（有些平台就这样发）
  const req = withQuery('msg_signature=a+b&timestamp=1&nonce=n&echostr=ab+cd/ef=');
  const p = readCallbackParams(req);
  eq('未编码的 + 保留', p.echostr, 'ab+cd/ef=');
  eq('signature 里的 + 也保留', p.signature, 'a+b');
}

console.log('\n[已编码的 %2B 要解成 +]');
{
  const req = withQuery('msg_signature=s&timestamp=1&nonce=n&echostr=ab%2Bcd%2Fef%3D');
  const p = readCallbackParams(req);
  eq('解成 + / =', p.echostr, 'ab+cd/ef=');
}

console.log('\n[对比：用 searchParams 会坏掉]');
{
  const req = withQuery('echostr=ab+cd');
  eq('searchParams 把 + 变成空格（这就是要绕开的原因）', new URL(req.url).searchParams.get('echostr'), 'ab cd');
  eq('我们的解析保留 +', readQueryRaw(req, 'echostr'), 'ab+cd');
}

console.log('\n[缺失参数返回空串]');
{
  const req = withQuery('timestamp=1');
  const p = readCallbackParams(req);
  eq('signature 为空', p.signature, '');
  eq('echostr 为空', p.echostr, '');
}

console.log('\n[没有 query]');
{
  const req = new Request('https://example.com/api/v1/wecom/callback');
  eq('返回 null', readQueryRaw(req, 'echostr'), null);
}

console.log('\n[参数顺序无关、多了别的参数也不影响]');
{
  const req = withQuery('foo=1&echostr=xyz&bar=2&nonce=n&timestamp=9&msg_signature=s');
  const p = readCallbackParams(req);
  eq('echostr 取到', p.echostr, 'xyz');
  eq('nonce 取到', p.nonce, 'n');
}

console.log('\n[值里含 = 号不截断]');
{
  const req = withQuery('echostr=abc==');
  eq('保留结尾的 =', readQueryRaw(req, 'echostr'), 'abc==');
}

console.log('\n[非法百分号编码不崩]');
{
  const req = withQuery('echostr=%E0%A4%A');
  eq('原样返回而不是抛错', readQueryRaw(req, 'echostr'), '%E0%A4%A');
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
