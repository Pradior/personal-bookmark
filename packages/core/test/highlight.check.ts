/**
 * 高亮定位的自检
 *
 *   pnpm --filter @pb/core check:highlight
 *
 * 定位错位是**静默的**：不报错，只是标在别的句子上。
 * 所以这里把偏移、重复引文、前后文消歧、重叠、缺失全钉住。
 */
import { locateHighlights, contextAround, type HighlightAnchor } from '../src/highlight.ts';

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

function truthy(label: string, actual: boolean): void {
  if (actual) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}`);
  }
}

const TEXT =
  '第一段内容。Obsidian 的优点是本地优先。' +
  '第二段讲了别的事情。' +
  '第三段又提到 Obsidian 的双链，这一处的 Obsidian 才是重点。';

console.log('\n[偏移直接命中]');
{
  const quote = '第二段讲了别的事情';
  const offset = TEXT.indexOf(quote);
  const r = locateHighlights(TEXT, [{ id: 'h1', quote, offset }]);
  eq('一条命中', r.ranges.length, 1);
  eq('区间正确', TEXT.slice(r.ranges[0]!.start, r.ranges[0]!.end), quote);
  eq('没有 missed', r.missed, []);
}

console.log('\n[偏移过期但引文唯一：靠搜索找回]');
{
  const quote = '本地优先';
  const r = locateHighlights(TEXT, [{ id: 'h1', quote, offset: 0 }]);
  eq('仍然命中', r.ranges.length, 1);
  eq('定位到真正的位置', TEXT.slice(r.ranges[0]!.start, r.ranges[0]!.end), quote);
}

console.log('\n[重复引文：用前后文消歧]');
{
  // "Obsidian" 出现 3 次，只有最后一条后面跟着"的双链"
  const anchors: HighlightAnchor[] = [
    { id: 'h1', quote: 'Obsidian', suffix: ' 的双链，这一处' },
  ];
  const r = locateHighlights(TEXT, anchors);
  eq('命中一次', r.ranges.length, 1);
  const start = r.ranges[0]!.start;
  truthy('选中的是带"双链"的那一处', TEXT.slice(start, start + 30).includes('的双链'));
}

console.log('\n[前后文都不匹配时：退回第一次出现]');
{
  const r = locateHighlights(TEXT, [
    { id: 'h1', quote: 'Obsidian', prefix: '完全不存在的前文', suffix: '也不存在的后文' },
  ]);
  eq('仍然给一个结果', r.ranges.length, 1);
  eq('取第一次出现', r.ranges[0]!.start, TEXT.indexOf('Obsidian'));
}

console.log('\n[引文不存在：进 missed]');
{
  const r = locateHighlights(TEXT, [{ id: 'h1', quote: '这段话根本不在正文里' }]);
  eq('没有区间', r.ranges, []);
  eq('记进 missed', r.missed.length, 1);
}

console.log('\n[空引文不崩]');
{
  const r = locateHighlights(TEXT, [{ id: 'h1', quote: '' }]);
  eq('空引文进 missed', r.missed.length, 1);
  eq('没有区间', r.ranges.length, 0);
}

console.log('\n[重叠区间：只留第一个，避免嵌套 mark]');
{
  const a = TEXT.indexOf('Obsidian 的优点是');
  const anchors: HighlightAnchor[] = [
    { id: 'big', quote: TEXT.slice(a, a + 20) },
    { id: 'small', quote: 'Obsidian', offset: a },
  ];
  const r = locateHighlights(TEXT, anchors);
  eq('只保留一条', r.ranges.length, 1);
  eq('保留的是先处理的那条', r.ranges[0]!.id, 'big');
}

console.log('\n[结果按位置排序]');
{
  const r = locateHighlights(TEXT, [
    { id: 'later', quote: '第三段又提到' },
    { id: 'earlier', quote: '第一段内容' },
  ]);
  eq('按 start 升序', r.ranges.map((x) => x.id), ['earlier', 'later']);
}

console.log('\n[contextAround：保存时取指纹]');
{
  const quote = 'Obsidian 的优点是';
  const start = TEXT.indexOf(quote);
  const ctx = contextAround(TEXT, start, quote.length);
  eq('prefix 是引文之前的片段', ctx.prefix.endsWith('第一段内容。'), true);
  truthy('suffix 从引文之后开始', ctx.suffix.startsWith('本地优先'));

  // 用取出来的指纹再定位，应当能精确回到同一处
  const back = locateHighlights(TEXT, [{ id: 'h1', quote, ...ctx }]);
  eq('指纹能把自己找回来', back.ranges[0]!.start, start);
}

console.log('\n[多字节字符的偏移]');
{
  const text = '🎄圣诞快乐，这是一段带 emoji 的正文。';
  const quote = '这是一段';
  const start = text.indexOf(quote);
  const r = locateHighlights(text, [{ id: 'h1', quote, offset: start }]);
  eq('emoji 前的偏移也对', r.ranges[0]!.start, start);
  eq('切出来就是引文', text.slice(r.ranges[0]!.start, r.ranges[0]!.end), quote);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
