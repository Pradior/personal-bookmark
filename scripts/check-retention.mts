/**
 * 回收站保留期的自检
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-retention.mts
 *
 * 这里只测**纯函数** isTrashExpired —— 时间边界算错会误删用户数据，
 * 是这类功能里唯一值得也唯一能离线测的部分。真正的删除要连库，
 * 由 NAS 上的实际运行验证。
 */
process.env.DATABASE_URL ??= 'postgres://user:pass@127.0.0.1:5432/db';

const { isTrashExpired } = await import('../apps/worker/src/jobs/purgeTrash.ts');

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

const NOW = new Date('2026-11-30T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

console.log('\n[保留 30 天]');
{
  ok('29 天前 → 未过期', !isTrashExpired(daysAgo(29), 30, NOW));
  ok('31 天前 → 已过期', isTrashExpired(daysAgo(31), 30, NOW));
  ok('刚好 30 天 → 未过期（边界保留）', !isTrashExpired(daysAgo(30), 30, NOW));
  ok('31 天零 1 秒 → 已过期', isTrashExpired(daysAgo(30.0001), 30, NOW));
}

console.log('\n[关闭清理：retentionDays <= 0]');
{
  ok('0 → 永不过期', !isTrashExpired(daysAgo(9999), 0, NOW));
  ok('负数 → 永不过期', !isTrashExpired(daysAgo(9999), -1, NOW));
}

console.log('\n[没有 trashedAt 的条目不该被删]');
{
  ok('null 不算过期', !isTrashExpired(null, 30, NOW));
  // 没进过回收站却带着 status='trashed' 的数据不一致情况，也不能被误删
  ok('null + 保留 1 天仍不过期', !isTrashExpired(null, 1, NOW));
}

console.log('\n[自定义天数]');
{
  ok('保留 7 天：8 天前过期', isTrashExpired(daysAgo(8), 7, NOW));
  ok('保留 7 天：6 天前不过期', !isTrashExpired(daysAgo(6), 7, NOW));
  ok('保留 365 天：300 天前不过期', !isTrashExpired(daysAgo(300), 365, NOW));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
