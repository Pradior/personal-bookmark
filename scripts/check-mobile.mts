/**
 * 移动端适配的冒烟测试（真机 HTTP + CSS 文本检查）
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-mobile.mts http://127.0.0.1:3116
 *
 * 为什么必须做：iOS PWA 上原来的问题全是"桌面端正常、窄屏崩掉"，
 * 编译和类型检查一点都不会报。只能靠"渲染出来的 HTML 里有没有那个入口"
 * 和"CSS 里有没有那条断点规则"来判断。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { SignJWT } from 'jose';

const base = (process.argv[2] ?? 'http://127.0.0.1:3116').replace(/\/+$/, '');
const secret = process.env.AUTH_SECRET ?? '';
const configDir = process.env.CONFIG_DIR ?? '';
const webRoot = join(import.meta.dirname, '..', 'apps', 'web');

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

const css = readFileSync(join(webRoot, 'app', 'mobile.css'), 'utf8');
const layout = readFileSync(join(webRoot, 'app', 'layout.tsx'), 'utf8');

console.log('\n[CSS 被引入]');
{
  ok('layout 引入了 mobile.css', layout.includes("import './mobile.css'"));
}

console.log('\n[iOS 26 液态玻璃导航与抽屉]');
{
  ok('有 .nav-toggle', /\.nav-toggle \{/.test(css));
  ok('窄屏显示悬浮玻璃菜单圆球', /@media \(max-width: 1023px\)[\s\S]*?\.nav-toggle \{[\s\S]*?display: flex/.test(css));
  ok('有右上角玻璃操作胶囊', /\.mobile-top-actions \{[\s\S]*?display: flex/.test(css));
  ok('有底部悬浮液态玻璃 Tab 栏', /\.mobile-tabbar \{[\s\S]*?display: flex/.test(css));
  ok('有独立圆形搜索按钮', /\.mobile-tabbar-search \{/.test(css));
  ok('有抽屉面板', /\.nav-drawer-panel \{/.test(css));
  ok('抽屉里的侧栏强制显示', /\.nav-drawer-body \.sidebar \{[\s\S]*?display: flex/.test(css));
  ok('列表顶栏给顶部悬浮玻璃控件留足安全高度', /\.topbar \{[\s\S]*?env\(safe-area-inset-top, 0px\) \+ 64px/.test(css));
}

console.log('\n[卡片与多选态]');
{
  ok('meta 允许换行', /\.card-meta \{[\s\S]*?flex-wrap: wrap/.test(css));
  ok('meta 每项不拆字', /\.card-meta > \* \{[\s\S]*?white-space: nowrap/.test(css));
  ok('单列卡片文字列允许收缩', /grid-template-columns: 76px minmax\(0, 1fr\)/.test(css));
  ok('非多选态默认隐藏卡片复选框', /\.item-list:not\(\.is-selecting\) \.card-wrap > \.card-check/.test(css));
  ok('超窄屏隐藏单列缩略图', /@media \(max-width: 360px\)/.test(css));
}

console.log('\n[阅读页顶栏与底部居中玻璃条]');
{
  ok('窄屏隐藏 meta', /\.reader-meta \{\s*display: none/.test(css));
  ok('窄屏有显式返回按钮', /\.reader-back-btn \{[\s\S]*?display: inline-flex/.test(css));
  ok('底部阅读浮条居中悬浮', /\.reader-fab \{[\s\S]*?left: 50%/.test(css));
  const reader = readFileSync(join(webRoot, 'app', 'item', '[id]', 'page.tsx'), 'utf8');
  ok('阅读页顶栏有返回按钮组件', reader.includes('ReaderBackButton'));
  ok('阅读页顶栏有全屏按钮', reader.includes('ReaderFullscreen'));
  ok('上下篇是图标按钮', reader.includes('IconArrowUp') && reader.includes('IconArrowDown'));
  ok('图标都带 aria-label', (reader.match(/aria-label="/g) ?? []).length >= 2);
}

console.log('\n[设置页顶部重排]');
{
  ok('分区 tab 换行不横向滚动', /\.settings-nav \{[\s\S]*?flex-wrap: wrap/.test(css));
  ok(
    '显式声明两行高度（否则顶部出现空白带）',
    css.includes('grid-template-rows: auto minmax(0, 1fr)'),
  );
  ok('手机隐藏分区标题与主题切换', /\.settings-head \{\s*display: none/.test(css));
  ok('手机显示「设置」小标题', /\.settings-nav-title \{\s*display: block/.test(css));
  ok('表格窄屏横向滚动', /\.panel table \{[\s\S]*?overflow-x: auto/.test(css));
  ok(
    'nav 规则只有一条（重复规则会互相覆盖难排查）',
    (css.match(/^\s*\.settings-nav \{/gm) ?? []).length === 1,
  );
}

console.log('\n[iOS PWA 安全区]');
{
  ok('顶栏避让刘海', css.includes('env(safe-area-inset-top'));
  ok('底部避让 home 指示条', css.includes('env(safe-area-inset-bottom'));
}

// ── 真机渲染：未登录也应能看到抽屉按钮所在的 layout（被重定向则跳过） ──
if (!secret || !configDir) {
  console.log('\n（跳过 HTTP 部分：需要 AUTH_SECRET 与 CONFIG_DIR）');
} else {
  const epoch = randomInt(1, 2_000_000_000);
  await mkdir(configDir, { recursive: true });
  await writeFile(
    join(configDir, 'auth.json'),
    JSON.stringify({
      version: 1,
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

  const res = await fetch(`${base}/inbox`, {
    headers: { cookie: `pb_session=${token}` },
    redirect: 'manual',
  });
  const html = await res.text();

  console.log('\n[收件箱页：抽屉入口存在]');
  ok('状态 200', res.status === 200, res.status);
  ok('渲染了 nav-toggle', html.includes('nav-toggle'));
  ok('按钮有无障碍标签', html.includes('aria-label="打开导航"'));
  ok('侧栏内容仍在 DOM（抽屉用同一份）', html.includes('收件箱'));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
