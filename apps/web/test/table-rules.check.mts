/**
 * 多维表格规则的直检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/table-rules.check.mts
 *
 * 重点：
 *   - 改类型/脏值不能把数据写坏（非法值退化成默认值，而不是丢掉整行）
 *   - 排序时空值永远在最后（升序降序都一样）
 *   - CSV 里的逗号/引号/换行必须转义，否则导出的文件打不开
 */
import {
  FIELD_TYPES,
  cellText,
  coerceCell,
  csvCell,
  defaultFields,
  defaultValueFor,
  filterRows,
  isValidFields,
  normalizeRowData,
  sortRows,
  toCsv,
  type FieldDef,
} from '../lib/tableRules';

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

const text: FieldDef = { id: 'a', name: '文本', type: 'text' };
const num: FieldDef = { id: 'b', name: '数字', type: 'number' };
const sel: FieldDef = { id: 'c', name: '单选', type: 'select', options: ['甲', '乙'] };
const check: FieldDef = { id: 'd', name: '勾选', type: 'checkbox' };
const date: FieldDef = { id: 'e', name: '日期', type: 'date' };
const url: FieldDef = { id: 'f', name: '链接', type: 'url' };

console.log('\n[字段类型]');
{
  eq('六种类型', FIELD_TYPES.length, 6);
  const ids = FIELD_TYPES.map((f) => f.type);
  eq('类型集合', ids, ['text', 'number', 'select', 'checkbox', 'date', 'url']);
  eq('文本默认空串', defaultValueFor('text'), '');
  eq('数字默认 null', defaultValueFor('number'), null);
  eq('勾选默认 false', defaultValueFor('checkbox'), false);
}

console.log('\n[取值校验]');
{
  eq('文本原样', coerceCell(text, '你好'), '你好');
  eq('文本超长截断', (coerceCell(text, 'a'.repeat(3000)) as string).length, 2000);
  eq('数字字符串转数字', coerceCell(num, '42'), 42);
  eq('数字非数字拒绝', coerceCell(num, 'abc'), null);
  eq('数字空串转 null', coerceCell(num, ''), null);
  eq('单选在候选内', coerceCell(sel, '甲'), '甲');
  eq('单选不在候选内拒绝', coerceCell(sel, '丙'), null);
  eq('单选空串清空', coerceCell(sel, ''), '');
  eq('勾选 true', coerceCell(check, true), true);
  eq('勾选字符串 true', coerceCell(check, 'true'), true);
  eq('日期合法', coerceCell(date, '2026-12-03'), '2026-12-03');
  eq('日期格式不对拒绝', coerceCell(date, '2026/12/03'), null);
  eq('链接原样', coerceCell(url, 'https://a.b'), 'https://a.b');
}

console.log('\n[整行规范化]');
{
  const fields = [text, num, sel, check];
  const out = normalizeRowData(fields, { a: '名称', b: '7', c: '乙', d: true });
  eq('正常行', out, { a: '名称', b: 7, c: '乙', d: true });

  const withJunk = normalizeRowData(fields, { a: 'x', b: '不是数字', c: '丙', d: 'maybe' });
  eq('脏值退化成默认', withJunk, { a: 'x', b: null, c: '', d: false });

  const partial = normalizeRowData(fields, { a: '只有这一个' });
  eq('缺字段补默认', partial, { a: '只有这一个', b: null, c: '', d: false });

  eq('多出来的键被丢弃', Object.keys(normalizeRowData(fields, { zzz: 1 })), ['a', 'b', 'c', 'd']);
}

console.log('\n[显示文本]');
{
  eq('空值', cellText(text, null), '');
  eq('勾选是 ✓', cellText(check, true), '✓');
  eq('未勾选是空', cellText(check, false), '');
  eq('数字转字符串', cellText(num, 12), '12');
}

console.log('\n[排序：空值永远在最后]');
{
  const rows = [
    { data: { b: 3 } },
    { data: { b: null } },
    { data: { b: 1 } },
    { data: { b: '' } },
    { data: { b: 2 } },
  ];
  const asc = sortRows(rows, [num], { fieldId: 'b', desc: false });
  eq('升序', asc.map((r) => r.data.b), [1, 2, 3, null, '']);

  const desc = sortRows(rows, [num], { fieldId: 'b', desc: true });
  eq('降序时空值仍在最后', desc.map((r) => r.data.b), [3, 2, 1, null, '']);

  eq('不排序时保持原顺序', sortRows(rows, [num], null).map((r) => r.data.b), [3, null, 1, '', 2]);
}

console.log('\n[排序：中文按拼音]');
{
  const rows = [{ data: { a: '丙' } }, { data: { a: '甲' } }, { data: { a: '乙' } }];
  const out = sortRows(rows, [text], { fieldId: 'a', desc: false });
  // localeCompare('zh-Hans-CN') 的拼音序：丙(bing) < 甲(jia) < 乙(yi)
  eq('拼音顺序', out.map((r) => r.data.a), ['丙', '甲', '乙']);
}

console.log('\n[筛选]');
{
  const rows = [
    { data: { a: '苹果', b: 1 } },
    { data: { a: '香蕉', b: 2 } },
    { data: { a: 'Apple', b: 3 } },
  ];
  eq('空查询返回全部', filterRows(rows, [text, num], '').length, 3);
  eq('按文本命中', filterRows(rows, [text], '香').length, 1);
  eq('不区分大小写', filterRows(rows, [text], 'apple').length, 1);
  eq('数字单元格也能命中', filterRows(rows, [num], '2').length, 1);
}

console.log('\n[CSV]');
{
  eq('普通值原样', csvCell('abc'), 'abc');
  eq('逗号加引号', csvCell('a,b'), '"a,b"');
  eq('引号转义', csvCell('他说"嗨"'), '"他说""嗨"""');
  eq('换行加引号', csvCell('第一行\n第二行'), '"第一行\n第二行"');

  const fields = [text, check];
  const csv = toCsv(fields, [{ data: { a: '带,逗号', d: true } }]);
  ok('有 BOM', csv.startsWith('\uFEFF'), csv.slice(0, 3));
  ok('表头是字段名', csv.includes('文本,勾选'), csv);
  ok('单元格被转义', csv.includes('"带,逗号"'), csv);
  ok('用 CRLF 换行', csv.includes('\r\n'), '');
}

console.log('\n[字段定义校验]');
{
  ok('默认字段合法', isValidFields(defaultFields()));
  ok('空数组合法', isValidFields([]));
  ok('不是数组', !isValidFields({}));
  ok('缺 id', !isValidFields([{ name: 'a', type: 'text' }]));
  ok('未知类型', !isValidFields([{ id: 'a', name: 'a', type: 'money' }]));
  ok('id 重复', !isValidFields([{ id: 'a', name: 'x', type: 'text' }, { id: 'a', name: 'y', type: 'text' }]));
  ok('超过 50 列', !isValidFields(Array.from({ length: 51 }, (_, i) => ({ id: `f${i}`, name: 'n', type: 'text' }))));
  ok('名称超长', !isValidFields([{ id: 'a', name: 'x'.repeat(61), type: 'text' }]));
  ok('options 里有非字符串', !isValidFields([{ id: 'a', name: 'n', type: 'select', options: [1] }]));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
