/**
 * 设置页渲染冒烟测试（真机 HTTP，不用数据库）
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-settings-page.mts http://127.0.0.1:3114
 *
 * 为什么要单独做这个：设置页改成了「分区导航 + 卡片」，这类改动
 * 编译能过、类型也对，但**渲染出来可能是空的或者挤成一列**。
 * 单元测试看不出来，只有真打开页面才知道。
 *
 * 认证用一个手工签的会话 JWT —— 和 app 用的是同一套（HS256 + AUTH_SECRET），
 * 所以不需要数据库也不需要密码。
 */
import { SignJWT } from 'jose';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';

const base = (process.argv[2] ?? 'http://127.0.0.1:3114').replace(/\/+$/, '');
const secret = process.env.AUTH_SECRET ?? '';
const configDir = process.env.CONFIG_DIR ?? '';

if (!secret || !configDir) {
  console.error('需要 AUTH_SECRET 与 CONFIG_DIR');
  process.exit(1);
}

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

// 造一份凭据文件，让服务端认为"已初始化"，再用同一套密钥签 token
const epoch = randomInt(1, 2_000_000_000);
await mkdir(configDir, { recursive: true });
await writeFile(
  join(configDir, 'auth.json'),
  JSON.stringify({
    version: 1,
    // 这里的哈希不会被用到：我们只用 token，不登录
    passwordHash: 'scrypt$16384$8$1$AAAA$BBBB',
    createdAt: new Date().toISOString(),
    sessionEpoch: epoch,
  }),
  'utf8',
);

const token = await new SignJWT({ sub: 'owner', ep: epoch })
  .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
  .setIssuedAt()
  .setIssuer('personal-bookmark')
  .setAudience('personal-bookmark')
  .setExpirationTime('30d')
  .sign(new TextEncoder().encode(secret));

const cookie = `pb_session=${token}`;

async function get(path: string, withCookie = true): Promise<{ status: number; body: string }> {
  const res = await fetch(`${base}${path}`, {
    headers: withCookie ? { cookie } : {},
    redirect: 'manual',
  });
  return { status: res.status, body: await res.text() };
}

console.log(`\n[目标] ${base}`);

console.log('\n[未登录应被挡到登录页]');
{
  const r = await get('/settings', false);
  ok('不返回 200 内容页', r.status !== 200 || !r.body.includes('settings-shell'), r.status);
}

console.log('\n[概览页]');
{
  const r = await get('/settings');
  ok('状态 200', r.status === 200, r.status);
  ok('渲染了设置外壳', r.body.includes('settings-shell'));
  ok('渲染了分区导航', r.body.includes('settings-nav'));
  ok('有 6 个分区', ['概览', '外观', '账户与安全', '采集来源', '自动分类', '系统信息'].every((s) => r.body.includes(s)));
  ok('默认选中概览', r.body.includes('is-active'));
  ok('概览里有账户卡片', r.body.includes('单用户实例'));
}

console.log('\n[外观页：强调色]');
{
  const r = await get('/settings?tab=appearance');
  ok('状态 200', r.status === 200, r.status);
  ok('渲染了色块容器', r.body.includes('accent-picker'));
  ok('石墨绿在', r.body.includes('石墨绿'));
  ok('靛蓝在', r.body.includes('靛蓝'));
  ok('琥珀在', r.body.includes('琥珀'));
  ok('主题切换也在', r.body.includes('theme-switch'));
}

console.log('\n[其它分区都能渲染]');
{
  const cases: Array<[string, string]> = [
    ['/settings?tab=security', '访问令牌'],
    ['/settings?tab=sources', '站点凭据'],
    ['/settings?tab=classify', '自动分类'],
    ['/settings?tab=about', '系统信息'],
  ];
  for (const [path, marker] of cases) {
    const r = await get(path);
    ok(`${path} 渲染 ${marker}`, r.status === 200 && r.body.includes(marker), r.status);
  }
}

console.log('\n[未知 tab 回退到概览，不报错]');
{
  const r = await get('/settings?tab=nope');
  ok('状态 200', r.status === 200, r.status);
  ok('仍然渲染概览', r.body.includes('单用户实例'));
}

console.log('\n[主题初始化脚本包含 accent]');
{
  const r = await get('/login', false);
  ok('登录页可访问', r.status === 200, r.status);
  ok('内联脚本里设置了 data-accent', r.body.includes('pb-accent') || r.body.includes('data-accent'));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
