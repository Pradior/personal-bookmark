/**
 * 强调色调色板与 CSS 的一致性自检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/accent.check.mts
 *
 * 为什么要测：色板有两份"真相"——TS 里的 ACCENTS（渲染色块）和
 * CSS 里的 [data-accent='x'] 规则（真正生效的颜色）。
 * 加一个色但忘了写 CSS，界面会出现一个"点了没反应"的色块，
 * 而且完全不报错。这里用文本检查把两份钉在一起。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACCENTS,
  ACCENT_STORAGE_KEY,
  DEFAULT_ACCENT,
  isAccentId,
} from '../lib/accent.ts';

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

const css = readFileSync(join(import.meta.dirname, '../app/accent.css'), 'utf8');

console.log('\n[色板定义]');
{
  ok('至少 6 种强调色', ACCENTS.length >= 6, ACCENTS.length);
  ok('id 不重复', new Set(ACCENTS.map((a) => a.id)).size === ACCENTS.length);
  ok('默认色在列表里', ACCENTS.some((a) => a.id === DEFAULT_ACCENT));
  ok(
    'hex 都是合法颜色',
    ACCENTS.every((a) => /^#[0-9a-f]{6}$/i.test(a.hex)),
    ACCENTS.filter((a) => !/^#[0-9a-f]{6}$/i.test(a.hex)).map((a) => a.id),
  );
  ok('每个色都有名字', ACCENTS.every((a) => a.name.length > 0));
  ok('名字不重复', new Set(ACCENTS.map((a) => a.name)).size === ACCENTS.length);
}

console.log('\n[每个 id 都有对应的 CSS 规则]');
{
  for (const accent of ACCENTS) {
    // 浅色 + 护眼：一个选择器组
    const light = new RegExp(`\\[data-accent='${accent.id}'\\]`);
    // 深色：必须单独一套，否则深底上会糊
    const dark = new RegExp(`\\[data-theme='dark'\\]\\[data-accent='${accent.id}'\\]`);
    ok(`${accent.id} 有浅色规则`, light.test(css));
    ok(`${accent.id} 有深色规则`, dark.test(css));
  }
}

console.log('\n[每条规则都定义了必要的变量]');
{
  // 缺 --accent-fg 会导致按钮文字和背景同色，直接看不清
  for (const name of ['--accent:', '--accent-hover:', '--accent-fg:', '--accent-soft:']) {
    const count = css.split(name).length - 1;
    ok(`${name} 出现足够多次（≥ 色数×2）`, count >= ACCENTS.length * 2, count);
  }
}

console.log('\n[存储键与校验函数]');
{
  ok('存储键是 pb-accent', ACCENT_STORAGE_KEY === 'pb-accent');
  ok('认识 teal', isAccentId('teal'));
  ok('拒绝未知值', !isAccentId('purple'));
  ok('拒绝 null', !isAccentId(null));
  ok('拒绝空串', !isAccentId(''));
}

console.log('\n[布局：设置页要横跨两列]');
{
  ok('settings-shell 跨列', /grid-column:\s*2 \/ -1/.test(css));
  ok('窄屏回退到单列', /@media \(max-width: 1023px\)/.test(css));
  ok('内容区可滚动', /\.settings-content[\s\S]{0,200}overflow-y:\s*auto/.test(css));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
