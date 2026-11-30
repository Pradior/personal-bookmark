/**
 * 搜索高亮切分的自检
 *
 *   pnpm --filter @pb/web check:searchterms
 *
 * 断言重点：切出来的片段拼回去必须**逐字节等于原文**（否则界面上会丢字），
 * 以及正则元字符不能把正则搞崩。
 */
import { splitByTerms } from '../lib/searchTerms';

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

const join = (segs: { text: string }[]) => segs.map((s) => s.text).join('');
const hits = (segs: { text: string; hit: boolean }[]) => segs.filter((s) => s.hit).map((s) => s.text);

console.log('\n[单关键词]');
{
  const text = '用 Obsidian 搭建知识库';
  const segs = splitByTerms(text, 'obsidian');
  eq('拼回去等于原文', join(segs), text);
  eq('命中片段是原文里的写法（保留大小写）', hits(segs), ['Obsidian']);
}

console.log('\n[多关键词]');
{
  const text = 'Obsidian 和 Notion 怎么选';
  const segs = splitByTerms(text, 'obsidian notion');
  eq('拼回去等于原文', join(segs), text);
  eq('两个词都命中', hits(segs), ['Obsidian', 'Notion']);
}

console.log('\n[同一词多次出现]');
{
  const text = 'AI 是 AI 的 AI';
  const segs = splitByTerms(text, 'AI');
  eq('拼回去等于原文', join(segs), text);
  eq('三处都标', hits(segs).length, 3);
}

console.log('\n[没有查询词：原样一片]');
{
  const text = '一段普通文字';
  eq('不切分', splitByTerms(text, ''), [{ text, hit: false }]);
  eq('null 查询也不切分', splitByTerms(text, null), [{ text, hit: false }]);
}

console.log('\n[空文本]');
{
  eq('空文本返回空数组', splitByTerms('', 'AI'), []);
}

console.log('\n[正则元字符不当成正则]');
{
  const text = 'C++ 和 C# 还有 a.b(c)';
  for (const q of ['c++', 'c#', 'a.b(c)', '(', '[', '*']) {
    const segs = splitByTerms(text, q);
    eq(`「${q}」不崩且拼回原文`, join(segs), text);
  }
  eq('c++ 能字面命中', hits(splitByTerms(text, 'c++')), ['C++']);
}

console.log('\n[中文子串]');
{
  const text = '面包超人的新单元';
  const segs = splitByTerms(text, '面包超人');
  eq('拼回原文', join(segs), text);
  eq('命中', hits(segs), ['面包超人']);
}

console.log('\n[长词优先：obsi 不会把 obsidian 切碎]');
{
  const text = 'obsidian';
  const segs = splitByTerms(text, 'obsi obsidian');
  eq('整词命中，而不是切成 obsi + dian', hits(segs), ['obsidian']);
}

console.log('\n[查询词超过 8 个：只取前 8]');
{
  const words = Array.from({ length: 12 }, (_, i) => `w${i}`);
  const text = words.join(' ');
  const segs = splitByTerms(text, words.join(' '));
  ok('仍然拼回原文', join(segs) === text);

  // 注意 w1 会作为子串命中 w10/w11 —— 这与服务端 ILIKE 子串匹配一致，是对的。
  // 所以这里断言的是"只用了前 8 个查询词"，不是"命中数 <= 8"。
  const used = new Set(hits(segs));
  ok(
    '命中只来自前 8 个词',
    [...used].every((h) => words.slice(0, 8).some((w) => w.includes(h))),
    [...used],
  );
  ok('第 9 个词以后没有被当作查询词', !used.has('w8') && !used.has('w9'));
}

console.log('\n[大小写不敏感]');
{
  eq('小写查询命中大写原文', hits(splitByTerms('OBSIDIAN 很好用', 'obsidian')), ['OBSIDIAN']);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
