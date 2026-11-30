/**
 * 高亮 DOM 操作的自检（jsdom）
 *
 *   pnpm --filter @pb/web check:highlightdom
 *
 * 为什么值得单独测：wrapRange 是靠 splitText 把文本节点劈开的。
 * 劈错就会**丢文字**或把 mark 套错范围 —— 这种 bug 在界面上表现为
 * "高亮之后少了一句话"，非常难发现。所以每个用例都比对全文。
 */
import { JSDOM } from 'jsdom';
import {
  buildTextIndex,
  pointToOffset,
  unwrapHighlight,
  wrapRange,
} from '../lib/highlightDom';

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

function makeDom(html: string) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`);
  return { dom, doc: dom.window.document };
}

console.log('\n[单节点内包 mark：文字不丢]');
{
  const { doc } = makeDom('<p>前面的话，中间要高亮的部分，后面的话。</p>');
  const before = doc.body.textContent ?? '';
  const idx = buildTextIndex(doc.body);
  const start = idx.text.indexOf('中间要高亮的部分');
  const end = start + '中间要高亮的部分'.length;

  ok('包成功', wrapRange(doc as unknown as Document, doc.body, 'h1', start, end));
  eq('全文没有变化', doc.body.textContent, before);
  eq('mark 内容正确', doc.querySelector('mark[data-hl="h1"]')?.textContent, '中间要高亮的部分');
  eq('只产生一个 mark', doc.querySelectorAll('mark').length, 1);
}

console.log('\n[跨段落包 mark：两段各一个 mark]');
{
  const { doc } = makeDom('<p>第一段结尾</p><p>第二段开头</p>');
  const before = doc.body.textContent ?? '';
  const idx = buildTextIndex(doc.body);
  // 从"段结尾"的"尾"开始，到第二段的"段"为止（跨了两个文本节点）
  const start = idx.text.indexOf('尾');
  const end = idx.text.indexOf('段', start) + 1;

  wrapRange(doc as unknown as Document, doc.body, 'h1', start, end);
  eq('全文没有变化', doc.body.textContent, before);
  eq('产生两个 mark（跨节点）', doc.querySelectorAll('mark[data-hl="h1"]').length, 2);
  eq(
    '两个 mark 拼起来等于选中内容',
    [...doc.querySelectorAll('mark')].map((m) => m.textContent).join(''),
    '尾第二段',
  );
}

console.log('\n[边界：从节点开头到节点结尾]');
{
  const { doc } = makeDom('<p>整段都要高亮</p><p>不要</p>');
  const before = doc.body.textContent ?? '';
  const idx = buildTextIndex(doc.body);
  wrapRange(doc as unknown as Document, doc.body, 'h1', 0, '整段都要高亮'.length);
  eq('全文没有变化', doc.body.textContent, before);
  eq('第一段整体被包', doc.querySelector('mark')?.textContent, '整段都要高亮');
  eq('第二段没被碰', doc.querySelectorAll('p')[1]?.textContent, '不要');
}

console.log('\n[多条高亮互不干扰]');
{
  const { doc } = makeDom('<p>AAA 中间 BBB 中间 CCC</p>');
  const before = doc.body.textContent ?? '';
  const idx = buildTextIndex(doc.body);
  const a = idx.text.indexOf('AAA');
  const b = idx.text.indexOf('BBB');
  const c = idx.text.indexOf('CCC');

  wrapRange(doc as unknown as Document, doc.body, 'ha', a, a + 3);
  wrapRange(doc as unknown as Document, doc.body, 'hb', b, b + 3);
  wrapRange(doc as unknown as Document, doc.body, 'hc', c, c + 3);

  eq('全文没有变化', doc.body.textContent, before);
  eq('三个 mark 都在', doc.querySelectorAll('mark').length, 3);
  eq('id 各自正确', [...doc.querySelectorAll('mark')].map((m) => m.getAttribute('data-hl')), [
    'ha',
    'hb',
    'hc',
  ]);
}

console.log('\n[拆掉 mark：文字还原]');
{
  const { doc } = makeDom('<p>前面的话，中间要高亮的部分，后面的话。</p>');
  const before = doc.body.textContent ?? '';
  const idx = buildTextIndex(doc.body);
  const start = idx.text.indexOf('中间要高亮的部分');
  wrapRange(doc as unknown as Document, doc.body, 'h1', start, start + 8);

  unwrapHighlight(doc as unknown as Document, 'h1');
  eq('mark 被移除', doc.querySelectorAll('mark').length, 0);
  eq('全文还原', doc.body.textContent, before);
}

console.log('\n[相邻高亮拆掉一条：另一条不受影响]');
{
  const { doc } = makeDom('<p>AAA BBB</p>');
  const before = doc.body.textContent ?? '';
  const idx = buildTextIndex(doc.body);
  wrapRange(doc as unknown as Document, doc.body, 'ha', 0, 3);
  wrapRange(doc as unknown as Document, doc.body, 'hb', 4, 7);

  unwrapHighlight(doc as unknown as Document, 'ha');
  eq('只剩 hb', [...doc.querySelectorAll('mark')].map((m) => m.getAttribute('data-hl')), ['hb']);
  eq('全文还原', doc.body.textContent, before);
}

console.log('\n[buildTextIndex：跳过空文本节点]');
{
  const { doc } = makeDom('<p></p><p>有字</p><p>   </p>');
  const idx = buildTextIndex(doc.body);
  eq('拼接结果正确', idx.text, '有字   ');
  ok('索引区间连续', idx.nodes.every((n, i) => i === 0 || n.start === idx.nodes[i - 1]!.end));
}

console.log('\n[pointToOffset：文本节点与元素节点]');
{
  const { doc } = makeDom('<p>abcdef</p>');
  const idx = buildTextIndex(doc.body);
  const textNode = doc.querySelector('p')!.firstChild as Text;

  eq('文本节点内的偏移', pointToOffset(idx, textNode, 3), 3);
  eq('文本节点末尾', pointToOffset(idx, textNode, 6), 6);
  eq('超出长度被夹住', pointToOffset(idx, textNode, 99), 6);
  eq('元素节点取其后第一个文本节点', pointToOffset(idx, doc.querySelector('p')!, 0), 0);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
