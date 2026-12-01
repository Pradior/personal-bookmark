/**
 * 企业微信主动通知的自检（stub fetch，不发真实请求）
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-wecom-notify.mts
 *
 * 重点：token 必须缓存（企业微信对 gettoken 有每日次数限制），
 * token 过期要能自动刷新重试，60020 要给出可执行的提示。
 * 这些错了都不会报错，只是"消息没发出去"。
 */
import {
  buildDoneMessage,
  buildFailMessage,
  getAccessToken,
  notifyChannel,
  notifyUser,
  readNotifyConfig,
  resetNotifyBreaker,
  resetTokenCache,
  sendText,
} from '../apps/worker/src/wecomNotify.ts';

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

function ok(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${JSON.stringify(detail)}`}`);
  }
}

const realFetch = globalThis.fetch;
let calls: { url: string; body: unknown }[] = [];
let responder: (url: string) => unknown = () => ({ errcode: 0, errmsg: 'ok' });

function stubFetch(): void {
  calls = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(responder(url)), { status: 200 });
  }) as typeof fetch;
}

function restore(): void {
  globalThis.fetch = realFetch;
}

process.env.WECOM_CORP_ID = 'ww-corp';
process.env.WECOM_SECRET = 'secret-abc';
process.env.WECOM_AGENT_ID = '1000002';
const config = readNotifyConfig()!;

console.log('\n[配置]');
{
  ok('三项齐全才启用', config !== null);
  eq('corpId', config.corpId, 'ww-corp');
  delete process.env.WECOM_SECRET;
  eq('缺 secret 则不启用', readNotifyConfig(), null);
  process.env.WECOM_SECRET = 'secret-abc';
}

console.log('\n[token 缓存：只取一次]');
{
  resetTokenCache();
  stubFetch();
  responder = () => ({ errcode: 0, errmsg: 'ok', access_token: 'TOKEN-1', expires_in: 7200 });

  const a = await getAccessToken(config);
  const b = await getAccessToken(config);
  eq('拿到的 token', a, 'TOKEN-1');
  eq('第二次走缓存', b, 'TOKEN-1');
  eq('gettoken 只调了一次', calls.filter((c) => c.url.includes('gettoken')).length, 1);
  restore();
}

console.log('\n[token过期：自动刷新后重试一次]');
{
  resetTokenCache();
  stubFetch();
  let tokenCount = 0;
  responder = (url) => {
    if (url.includes('gettoken')) {
      tokenCount += 1;
      return { errcode: 0, errmsg: 'ok', access_token: `TOKEN-${tokenCount}`, expires_in: 7200 };
    }
    // 第一次发送返回 token 过期
    if (tokenCount === 1) return { errcode: 42001, errmsg: 'access_token expired' };
    return { errcode: 0, errmsg: 'ok' };
  };

  const result = await sendText(config, 'ZhangSan', 'hi');
  ok('重试后成功', result.ok);
  eq('取了两次 token', tokenCount, 2);
  eq('发了两次消息', calls.filter((c) => c.url.includes('message/send')).length, 2);
  restore();
}

console.log('\n[60020：IP 不在可信列表，提示要可执行]');
{
  resetTokenCache();
  stubFetch();
  responder = (url) => {
    if (url.includes('gettoken')) return { errcode: 0, access_token: 'T', expires_in: 7200 };
    return { errcode: 60020, errmsg: 'not allow to access from your ip' };
  };

  const result = await sendText(config, 'ZhangSan', 'hi');
  ok('返回失败', !result.ok);
  ok('错误里指出要配可信IP', (result.error ?? '').includes('企业可信IP'), result.error);
  restore();
}

console.log('\n[取 token 失败：不抛，返回 null]');
{
  resetTokenCache();
  stubFetch();
  responder = () => ({ errcode: 40001, errmsg: 'invalid credential' });
  eq('返回 null', await getAccessToken(config), null);
  restore();
}

console.log('\n[网络异常：不抛]');
{
  resetTokenCache();
  // 必须 await：否则后面的 stubFetch 会把它正在等的 fetch 换掉，
  // 断言就在错误的桩上跑（这个竞态第一次跑就抓到了）
  await (async () => {
    globalThis.fetch = (async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch;

    eq('取 token 返回 null', await getAccessToken(config), null);
    const r = await sendText(config, 'u', 'x');
    ok('发送返回失败而不是抛异常', !r.ok);
    restore();
  })();
}

console.log('\n[消息体格式]');
{
  resetTokenCache();
  stubFetch();
  responder = (url) =>
    url.includes('gettoken') ? { errcode: 0, access_token: 'T', expires_in: 7200 } : { errcode: 0 };
  await sendText(config, 'ZhangSan', '已存好');
  const body = calls.find((c) => c.url.includes('message/send'))?.body as {
    touser?: string;
    msgtype?: string;
    agentid?: number;
    text?: { content?: string };
  };
  eq('接收人', body?.touser, 'ZhangSan');
  eq('消息类型', body?.msgtype, 'text');
  eq('agentid 是数字', typeof body?.agentid, 'number');
  eq('内容', body?.text?.content, '已存好');
  restore();
}

console.log('\n[文案：完成]');
{
  const msg = buildDoneMessage({
    title: '存好！Obsidian全系列保姆指南',
    wordCount: 121,
    imageCount: 6,
    warnings: [],
    url: 'https://mp.weixin.qq.com/s/x',
  });
  ok('有标题', msg.includes('已存好'));
  ok('有字数与图数', msg.includes('121 字') && msg.includes('6 张图'));
}

console.log('\n[文案：完成但有警告]');
{
  const msg = buildDoneMessage({
    title: 'x',
    wordCount: 1,
    imageCount: 0,
    warnings: ['3 张图片下载失败'],
    url: null,
  });
  ok('带警告行', msg.includes('⚠'));
}

console.log('\n[文案：失败]');
{
  const msg = buildFailMessage('解析不出正文', 'https://a.b/c');
  ok('说明没抓到', msg.includes('没抓到正文'));
  ok('说明链接已存', msg.includes('链接已经存下来了'));
  ok('带上链接', msg.includes('https://a.b/c'));
}

console.log('\n[通道选择：webhook 优先于应用消息]');
{
  // 前面的用例改过 env，这里先全部清掉再逐项加回来
  delete process.env.WECOM_WEBHOOK;
  delete process.env.WECOM_CORP_ID;
  delete process.env.WECOM_SECRET;
  delete process.env.WECOM_AGENT_ID;
  eq('都没有 → none', notifyChannel(), 'none');

  process.env.WECOM_AGENT_ID = '1000002';
  process.env.WECOM_SECRET = 'secret-abc';
  process.env.WECOM_CORP_ID = 'ww-corp';
  eq('只有应用凭据 → app', notifyChannel(), 'app');

  process.env.WECOM_WEBHOOK = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc-123';
  eq('有 webhook → 优先 webhook', notifyChannel(), 'webhook');

  // 只认官方机器人地址，避免把消息发到别处
  process.env.WECOM_WEBHOOK = 'https://evil.example.com/cgi-bin/webhook/send?key=x';
  eq('非官方地址被拒 → 回退 app', notifyChannel(), 'app');

  delete process.env.WECOM_WEBHOOK;
}

console.log('\n[webhook 发送：不需要接收人]');
{
  resetNotifyBreaker();
  process.env.WECOM_WEBHOOK = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc-123';
  stubFetch();
  responder = () => ({ errcode: 0, errmsg: 'ok' });

  const result = await notifyUser(null, '已存好');
  ok('没有接收人也能发（发到群里）', result.ok);

  const body = calls[0]?.body as { msgtype?: string; text?: { content?: string } };
  eq('消息类型', body?.msgtype, 'text');
  eq('内容', body?.text?.content, '已存好');
  ok('打到 webhook 地址', Boolean(calls[0]?.url.includes('/webhook/send?key=')));

  delete process.env.WECOM_WEBHOOK;
  restore();
}

console.log('\n[webhook 连续失败后熔断]');
{
  resetNotifyBreaker();
  process.env.WECOM_WEBHOOK = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc-123';
  stubFetch();
  responder = () => ({ errcode: 93000, errmsg: 'invalid webhook url' });

  for (let i = 0; i < 3; i += 1) await notifyUser(null, 'x');
  const before = calls.length;
  const after = await notifyUser(null, 'y');

  ok('熔断后返回失败', !after.ok);
  ok('熔断后不再发请求', calls.length === before, { before, after: calls.length });

  delete process.env.WECOM_WEBHOOK;
  resetNotifyBreaker();
  restore();
}

console.log('\n[应用消息需要接收人]');
{
  resetNotifyBreaker();
  delete process.env.WECOM_WEBHOOK;
  process.env.WECOM_AGENT_ID = '1000002';
  process.env.WECOM_SECRET = 'secret-abc';
  process.env.WECOM_CORP_ID = 'ww-corp';

  const r = await notifyUser(null, 'x');
  ok('没有接收人时失败而不是发错人', !r.ok);
  eq('错误说明原因', r.error, '应用消息需要接收人');
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
