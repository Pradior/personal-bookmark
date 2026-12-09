/**
 * 正文编辑清理工具自检（jsdom）
 *   pnpm --filter @pb/web check:content-cleanup
 */
import { JSDOM } from 'jsdom';
import {
  cleanupScrapedDom,
  estimateWordCount,
  purifyFormattingDom,
  stripEditorArtifacts,
} from '../lib/contentCleanup';

let pass = 0;
let fail = 0;

function ok(label: string, cond: boolean, detail?: unknown) {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

function makeRoot(html: string): HTMLElement {
  const dom = new JSDOM(`<!doctype html><html><body><div id="r">${html}</div></body></html>`);
  if (typeof globalThis.NodeFilter === 'undefined') {
    (globalThis as unknown as { NodeFilter: typeof dom.window.NodeFilter }).NodeFilter =
      dom.window.NodeFilter;
  }
  return dom.window.document.getElementById('r') as HTMLElement;
}

console.log('\n[清理公众号空圆点与空段落]');
{
  const root = makeRoot(`
    <p>下面是提示词</p>
    <ul class="code-snippet__line-index"><li></li><li></li><li></li></ul>
    <ul><li></li><li>&nbsp;</li><li>有效条目</li></ul>
    <p><br></p>
    <section><div><span>  </span></div></section>
    <p><img src="/api/v1/assets/1" alt="图" /></p>
  `);
  const stats = cleanupScrapedDom(root);
  ok('清除了 5 个空列表项', stats.removedBullets === 5, stats);
  ok('清除了空段落/空容器', stats.removedEmptyBlocks >= 2, stats);
  ok('保留了有效条目', root.innerHTML.includes('有效条目'), root.innerHTML);
  ok('保留了图片所在段落', root.querySelectorAll('img').length === 1);
  ok('行号 ul 已移除', root.querySelector('.code-snippet__line-index') === null);
}

console.log('\n[纯化排版]');
{
  const root = makeRoot(`
    <p style="font-size: 9px; color: red;" class="wx-p">正文</p>
    <img src="/api/v1/assets/2" data-source="/api/v1/assets/2/source" width="600" style="border: 5px solid red" />
    <a href="https://example.com" style="color: pink">外链</a>
  `);
  const stripped = purifyFormattingDom(root);
  ok('剥离了杂乱 style/class', stripped >= 4, stripped);
  ok('段落不再带 inline style', root.querySelector('p')?.getAttribute('style') === null);
  ok('图片保留 src/data-source/width', root.querySelector('img')?.getAttribute('data-source') === '/api/v1/assets/2/source');
  ok('链接保留 href', root.querySelector('a')?.getAttribute('href') === 'https://example.com');
}

console.log('\n[保存前移除高亮壳与临时属性]');
{
  const root = makeRoot(`
    <p contenteditable="true">你好 <mark class="pb-hl" data-hl="abc">高亮文字</mark> 世界</p>
    <img src="/api/v1/assets/3" data-pb-bound="1" style="cursor: zoom-in;" />
  `);
  const clean = stripEditorArtifacts(root);
  ok('mark 外壳已展开', !clean.includes('<mark') && clean.includes('高亮文字'), clean);
  ok('临时属性已移除', !clean.includes('contenteditable') && !clean.includes('data-pb-bound'), clean);
}

console.log('\n[字数估算]');
{
  ok('中英混排估算准确', estimateWordCount('你好 Liquid Glass 2026') === 5, estimateWordCount('你好 Liquid Glass 2026'));
  ok('空串为 0', estimateWordCount('   ') === 0);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
