/**
 * API 鉴权的静态自检
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-api-auth.mts
 *
 * 为什么必须有：middleware 现在对 `/api/*` 一律放行（因为 API 有两种凭证：
 * 会话 Cookie 和 Bearer 令牌，middleware 跑在 Edge runtime 验不了令牌）。
 * 于是「每个路由自己验权限」就成了一条**隐式约定** ——
 * 谁新加一个路由忘了 authenticate()，数据就是裸奔的，而且不会有任何报错。
 *
 * 这个脚本枚举 app/api 下所有 route.ts，要求每个文件要么调用 authenticate()，
 * 要么在下面的白名单里（并写明理由）。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..', 'apps', 'web', 'app', 'api');

/**
 * 白名单：不需要会话/令牌的路由，每个都要有理由。
 * 新增条目必须能回答"它靠什么防止滥用"。
 */
const ALLOW = new Map<string, string>([
  ['v1/auth/login/route.ts', '登录本身：拿密码换会话'],
  ['v1/auth/logout/route.ts', '登出：清 cookie，无副作用'],
  ['v1/health/route.ts', '健康检查：容器探活用，不含数据'],
  ['v1/wecom/callback/route.ts', '企业微信回调：靠 msg_signature 验签，对方不可能有 Cookie'],
]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name === 'route.ts') out.push(full);
  }
  return out;
}

const files = walk(root);

/**
 * 通过共享 helper 鉴权的路由。
 *
 * 值是这个 helper 的文件路径 —— 检查会去**读 helper** 确认里面真的调了
 * authenticate()，而不是简单地放行。这样把鉴权集中到一处时，
 * 自检仍然有效（否则一抽出 helper，检查就形同虚设）。
 */
const VIA_HELPER = new Map<string, { helper: string; via: string }>([
  ['v1/assets/[id]/route.ts', { helper: 'apps/web/lib/assetResponse.ts', via: 'respondWithVariant' }],
  ['v1/assets/[id]/thumb/route.ts', { helper: 'apps/web/lib/assetResponse.ts', via: 'respondWithVariant' }],
]);

const webRoot = join(import.meta.dirname, '..', 'apps', 'web');
const helperSource = new Map<string, string>();
function readHelper(rel: string): string {
  const cached = helperSource.get(rel);
  if (cached) return cached;
  const src = readFileSync(join(import.meta.dirname, '..', rel), 'utf8');
  helperSource.set(rel, src);
  return src;
}

let pass = 0;
let fail = 0;

console.log(`\n扫描 ${files.length} 个路由…\n`);

for (const file of files) {
  const rel = relative(root, file).replaceAll('\\', '/');
  const src = readFileSync(file, 'utf8');
  const hasAuth = /authenticate\s*\(/.test(src);
  const allowed = ALLOW.has(rel);
  const helper = VIA_HELPER.get(rel);

  if (hasAuth) {
    pass += 1;
    console.log(`  ok   ${rel}`);
  } else if (allowed) {
    pass += 1;
    console.log(`  ok   ${rel}   （白名单：${ALLOW.get(rel)}）`);
  } else if (helper && src.includes(`${helper.via}(`)) {
    // 路由通过 helper 鉴权 —— 但要去 helper 里确认真的验了
    const helperSrc = readHelper(helper.helper);
    const helperAuthed = /authenticate\s*\(/.test(helperSrc);
    if (helperAuthed) {
      pass += 1;
      console.log(`  ok   ${rel}   （经 ${helper.via}()，helper 内部已鉴权）`);
    } else {
      fail += 1;
      console.log(`  FAIL ${rel}   经 ${helper.via}()，但 ${helper.helper} 里没有 authenticate()`);
    }
  } else {
    fail += 1;
    console.log(`  FAIL ${rel}   既没调用 authenticate()，也不在白名单里`);
  }
}

console.log('\n[白名单里的路由要真的存在]');
for (const [rel, reason] of ALLOW) {
  const exists = files.some((f) => relative(root, f).replaceAll('\\', '/') === rel);
  if (exists) {
    pass += 1;
    console.log(`  ok   ${rel}`);
  } else {
    fail += 1;
    console.log(`  FAIL 白名单里的 ${rel} 已经不存在了（${reason}）—— 删掉这条`);
  }
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
