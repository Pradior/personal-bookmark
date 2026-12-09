/**
 * viewOptions 的自检
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/view-options.check.mts
 *
 * URL 参数是最容易"写错还不报错"的地方：sort 拼错就静默回默认，
 * 用户以为排序没生效；默认值进 URL 又会让地址栏越来越脏。
 */
import {
  DEFAULT_VIEW,
  buildViewHref,
  isCustomView,
  parseViewOptions,
  sortDirection,
  sourcesInList,
} from '../lib/viewOptions';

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

console.log('\n[解析 URL 参数]');
{
  eq('全空 → 默认', parseViewOptions({}), DEFAULT_VIEW);
  eq('只给 sort', parseViewOptions({ sort: 'old' }), { ...DEFAULT_VIEW, sort: 'old' });
  eq('只给类别', parseViewOptions({ source: 'xhs' }), { ...DEFAULT_VIEW, source: 'xhs' });
  eq('只给布局', parseViewOptions({ layout: 'list' }), { ...DEFAULT_VIEW, layout: 'list' });
  eq('只给瀑布流布局', parseViewOptions({ layout: 'masonry' }), { ...DEFAULT_VIEW, layout: 'masonry' });
}

console.log('\n[非法值：回默认而不是崩]');
{
  eq('sort 拼错', parseViewOptions({ sort: 'newest' }).sort, 'new');
  eq('source 拼错', parseViewOptions({ source: 'weibo' }).source, 'all');
  eq('layout 拼错', parseViewOptions({ layout: 'carousel' }).layout, 'grid');
  eq('空串', parseViewOptions({ sort: '', source: '', layout: '' }), DEFAULT_VIEW);
}

console.log('\n[拼 URL：默认值不进地址栏]');
{
  eq('全默认 → 干净路径', buildViewHref('/inbox', DEFAULT_VIEW), '/inbox');
  eq('改排序', buildViewHref('/inbox', { ...DEFAULT_VIEW, sort: 'old' }), '/inbox?sort=old');
  eq(
    '两个都改',
    buildViewHref('/all', { ...DEFAULT_VIEW, sort: 'old', source: 'wechat' }),
    '/all?sort=old&source=wechat',
  );
  eq('数组字段顺序稳定', buildViewHref('/x', { sort: 'new', source: 'web', layout: 'list' }), '/x?source=web&layout=list');
}

console.log('\n[往返一致]');
{
  const custom = { sort: 'old', source: 'douyin', layout: 'list' } as const;
  const href = buildViewHref('/inbox', custom);
  const query = href.split('?')[1] ?? '';
  const params = Object.fromEntries(new URLSearchParams(query).entries());
  eq('解析回来相同', parseViewOptions(params), custom);
}

console.log('\n[是否偏离默认（决定按钮上的小圆点）]');
{
  ok('默认不显示', !isCustomView(DEFAULT_VIEW));
  ok('改了排序就显示', isCustomView({ ...DEFAULT_VIEW, sort: 'old' }));
  ok('改了布局也显示', isCustomView({ ...DEFAULT_VIEW, layout: 'list' }));
}

console.log('\n[排序方向]');
{
  eq('new → desc', sortDirection('new'), 'desc');
  eq('old → asc', sortDirection('old'), 'asc');
}

console.log('\n[来源统计]');
{
  const set = sourcesInList([{ source: 'wechat' }, { source: 'xhs' }, { source: 'wechat' }]);
  eq('去重', [...set].sort(), ['wechat', 'xhs']);
  eq('空列表', [...sourcesInList([])].length, 0);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
