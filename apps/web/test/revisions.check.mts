/**
 * 版本历史规则的自检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/revisions.check.mts
 *
 * 这些规则错了都不会报错，只会让功能悄悄变差：
 *   - 节流太松 → 历史里几百条几乎一样的版本
 *   - 节流太紧 → 想回退的那一版没存上
 *   - 清理写反 → 把刚存的版本删掉、留下最旧的
 */
import {
  BIG_CHANGE_CHARS,
  MAX_REVISIONS,
  MIN_INTERVAL_MS,
  describeRevision,
  revisionsToPrune,
  shouldSnapshot,
} from '../lib/noteRevisions';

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

const NOW = new Date('2026-12-03T10:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

console.log('\n[第一次：没有历史时存一版]');
{
  ok('lastAt 为 null', shouldSnapshot({ lastAt: null, lastContent: null }, '内容', NOW));
}

console.log('\n[内容没变：不存]');
{
  ok(
    '完全相同',
    !shouldSnapshot({ lastAt: ago(MIN_INTERVAL_MS * 2), lastContent: '一样' }, '一样', NOW),
  );
}

console.log('\n[节流：时间不够且改动不大]');
{
  ok(
    '刚存过 30 秒 + 只改几个字 → 不存',
    !shouldSnapshot({ lastAt: ago(30_000), lastContent: '一二三四五六' }, '一二三四五六七', NOW),
  );
  ok(
    '刚存过 30 秒 + 改了 300 字 → 存（大改动不受间隔限制）',
    shouldSnapshot(
      { lastAt: ago(30_000), lastContent: 'x' },
      'x' + 'y'.repeat(BIG_CHANGE_CHARS),
      NOW,
    ),
  );
}

console.log('\n[节流：时间够了就存]');
{
  ok(
    '超过 2 分钟 → 存',
    shouldSnapshot({ lastAt: ago(MIN_INTERVAL_MS + 1), lastContent: '旧的' }, '旧的加一句', NOW),
  );
  ok(
    '刚好 2 分钟 → 存',
    shouldSnapshot({ lastAt: ago(MIN_INTERVAL_MS), lastContent: '旧的' }, '旧的加一句', NOW),
  );
}

console.log('\n[force：恢复前强制拍一版]');
{
  ok(
    'force 无视节流间隔',
    shouldSnapshot({ lastAt: ago(10_000), lastContent: '旧的' }, '旧的加了一句', NOW, {
      force: true,
    }),
  );
  // 但去重优先：内容一字未变时，force 也不该造出一条重复版本
  ok(
    'force 也不能造重复版本',
    !shouldSnapshot({ lastAt: ago(10_000), lastContent: '一样' }, '一样', NOW, { force: true }),
  );
}

console.log('\n[清理：保留最新的 N 条]');
{
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `r${i}`,
      createdAt: new Date(NOW.getTime() - i * 60_000),
    }));

  eq('没超上限不删', revisionsToPrune(mk(10), 50), []);
  eq('刚好等于上限不删', revisionsToPrune(mk(50), 50), []);

  const over = revisionsToPrune(mk(55), 50);
  eq('超出 5 条', over.length, 5);
  // r0 是最新的，应该保留；被删的必须是最旧的 50..54
  ok('删的是最旧的', over.sort().join(',') === 'r50,r51,r52,r53,r54'.split(',').sort().join(','), over);

  const shuffled = [
    { id: 'old', createdAt: new Date(NOW.getTime() - 9 * 60_000) },
    { id: 'new', createdAt: NOW },
    { id: 'mid', createdAt: new Date(NOW.getTime() - 5 * 60_000) },
  ];
  eq('输入乱序也按时间判断', revisionsToPrune(shuffled, 2), ['old']);
  eq('keep=0 全删', revisionsToPrune(shuffled, 0).length, 3);
}

console.log('\n[上限值本身]');
{
  ok(`MAX_REVISIONS = ${MAX_REVISIONS}`, MAX_REVISIONS === 50);
  ok(`MIN_INTERVAL_MS = ${MIN_INTERVAL_MS}`, MIN_INTERVAL_MS === 120_000);
}

console.log('\n[时间描述]');
{
  eq('刚刚', describeRevision(new Date(NOW.getTime() - 10_000), NOW), '刚刚');
  eq('5 分钟前', describeRevision(new Date(NOW.getTime() - 5 * 60_000), NOW), '5 分钟前');
  eq('3 小时前', describeRevision(new Date(NOW.getTime() - 3 * 3600_000), NOW), '3 小时前');
  eq('2 天前', describeRevision(new Date(NOW.getTime() - 2 * 86400_000), NOW), '2 天前');
  ok(
    '超过 30 天给具体日期',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(
      describeRevision(new Date(NOW.getTime() - 60 * 86400_000), NOW),
    ),
  );
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
