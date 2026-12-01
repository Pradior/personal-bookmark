/**
 * 阅读进度换算的自检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/reading-progress.check.mts
 *
 * 这些边界错了不会报错：
 *   - 短文章永远 0% → 列表看不到进度、恢复总回顶部
 *   - 恢复位置差几像素 → 一直判定失败、无限重试
 *   - 变化太小也发请求 → 滚动时狂写数据库
 */
import {
  isRestored,
  isWorthSaving,
  ratioFromScroll,
  scrollTopFor,
  shouldShowProgressBadge,
} from '../lib/readingProgress';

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

console.log('\n[滚动位置 → 比例]');
{
  eq('顶部 = 0', ratioFromScroll(0, 800, 4800), 0);
  eq('中间 = 0.5', ratioFromScroll(2000, 800, 4800), 0.5);
  eq('底部 = 1', ratioFromScroll(4000, 800, 4800), 1);
  eq('超出底部被夹住', ratioFromScroll(99999, 800, 4800), 1);
  eq('负值被夹住', ratioFromScroll(-50, 800, 4800), 0);
}

console.log('\n[内容不足一屏：算已读完]');
{
  eq('正好一屏', ratioFromScroll(0, 800, 800), 1);
  eq('比一屏还短', ratioFromScroll(0, 800, 300), 1);
  // 这条很重要：短文章若不按 1 算，会永远停在 0%，恢复也总回顶部
}

console.log('\n[比例 → 滚动位置]');
{
  eq('0 → 顶部', scrollTopFor(0, 800, 4800), 0);
  eq('0.5 → 中点', scrollTopFor(0.5, 800, 4800), 2000);
  eq('1 → 底部', scrollTopFor(1, 800, 4800), 4000);
  eq('超出范围被夹住', scrollTopFor(2, 800, 4800), 4000);
  eq('短内容 → 0', scrollTopFor(0.5, 800, 300), 0);
}

console.log('\n[往返一致]');
{
  for (const top of [0, 137, 1000, 3999]) {
    const ratio = ratioFromScroll(top, 800, 4800);
    eq(`top=${top} 往返回到原位`, scrollTopFor(ratio, 800, 4800), top);
  }
}

console.log('\n[恢复判定：允许 4px 误差]');
{
  ok('完全一致', isRestored(1000, 1000));
  ok('差 3px 算成功', isRestored(1003, 1000));
  ok('差 5px 算失败', !isRestored(1005, 1000));
  ok('负方向 3px 也算', isRestored(997, 1000));
}

console.log('\n[列表徽标：读完了就不显示]');
{
  ok('刚开始不显示', !shouldShowProgressBadge(0));
  ok('2% 不显示', !shouldShowProgressBadge(0.02));
  ok('5% 显示', shouldShowProgressBadge(0.05));
  ok('50% 显示', shouldShowProgressBadge(0.5));
  ok('98% 不显示', !shouldShowProgressBadge(0.98));
  ok('100% 不显示', !shouldShowProgressBadge(1));
}

console.log('\n[是否值得发请求]');
{
  ok('变化 1% 不发', !isWorthSaving(0.5, 0.498));
  ok('变化 2% 发', isWorthSaving(0.52, 0.5));
  ok('从头到 5% 发', isWorthSaving(0.05, 0));
  ok('回退 3% 也发', isWorthSaving(0.47, 0.5));
}

console.log('\n[NaN / Infinity 不污染数据]');
{
  eq('NaN → 0', ratioFromScroll(Number.NaN, 800, 4800), 0);
  // 非有限值一律按"未知"处理（0），而不是夹到 1：
  // 误标"已读完"会让列表里的进度徽标消失、用户以为读过了，比丢一次进度更糟
  eq('Infinity 视为未知 → 0', ratioFromScroll(Number.POSITIVE_INFINITY, 800, 4800), 0);
  eq('scrollTopFor NaN → 0', scrollTopFor(Number.NaN, 800, 4800), 0);
  ok('NaN 不值得保存', !isWorthSaving(Number.NaN, Number.NaN));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
