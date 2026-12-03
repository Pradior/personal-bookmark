/**
 * Markdown 转换的自检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/export-md.check.mts
 *
 * 为什么值得测：导出是"数据主权"的最后一道保险。转换器丢一段内容
 * 不会有任何报错，用户只会在几年后打开备份时才发现少了一半。
 * 所以每条都要断言"原文里的文字还在"。
 */
import { htmlToMarkdown } from '../lib/htmlToMarkdown';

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

console.log('\n[标题层级]');
{
  eq('h1', htmlToMarkdown('<h1>标题</h1>'), '# 标题');
  eq('h3', htmlToMarkdown('<h3>小节</h3>'), '### 小节');
  ok('h6', htmlToMarkdown('<h6>六级</h6>').startsWith('###### '));
}

console.log('\n[段落与行内样式]');
{
  const md = htmlToMarkdown('<p>普通<strong>加粗</strong>和<em>斜体</em>文字</p>');
  ok('加粗', md.includes('**加粗**'), md);
  ok('斜体', md.includes('*斜体*'), md);
  ok('文字没丢', md.includes('普通') && md.includes('文字'));
}

console.log('\n[链接与图片]');
{
  ok(
    '链接变成 [文字](url)',
    htmlToMarkdown('<p><a href="https://a.b">点我</a></p>').includes('[点我](https://a.b)'),
  );
  ok(
    '图片变成 ![alt](src)',
    htmlToMarkdown('<p><img src="/api/v1/assets/x" alt="配图" /></p>').includes(
      '![配图](/api/v1/assets/x)',
    ),
  );
}

console.log('\n[列表]');
{
  const md = htmlToMarkdown('<ul><li>第一</li><li>第二</li></ul>');
  ok('列表项变 -', md.includes('- 第一') && md.includes('- 第二'), md);
}

console.log('\n[引用]');
{
  const md = htmlToMarkdown('<blockquote>引用的一句话</blockquote>');
  ok('变成 > 前缀', md.startsWith('> 引用的一句话'), md);
}

console.log('\n[代码块：内容不能被转义坏]');
{
  const md = htmlToMarkdown('<pre><code>if (a &lt; b) { x &amp;&amp; y; }</code></pre>');
  ok('有围栏', md.includes('```'), md);
  ok('小于号还原', md.includes('a < b'), md);
  ok('&amp;&amp; 还原', md.includes('&&'), md);
  ok('没有残留 HTML 实体', !md.includes('&lt;'), md);
}

console.log('\n[行内 code]');
{
  ok('变成反引号', htmlToMarkdown('<p>用 <code>pnpm</code> 跑</p>').includes('`pnpm`'));
}

console.log('\n[HTML 实体]');
{
  const md = htmlToMarkdown('<p>A&nbsp;B &amp; C &quot;D&quot;</p>');
  ok('nbsp 变空格', md.includes('A B'), md);
  ok('&amp; 还原', md.includes('& C'), md);
  ok('引号还原', md.includes('"D"'), md);
}

console.log('\n[未知标签：剥掉标签但保留文字]');
{
  const md = htmlToMarkdown('<div><section><span>内容还在</span></section></div>');
  eq('只剩文字', md, '内容还在');
}

console.log('\n[多余空行收敛]');
{
  const md = htmlToMarkdown('<p>一</p><p>二</p><p>三</p>');
  ok('不超过两个连续换行', !/\n{3,}/.test(md), md);
  ok('三段都在', md.includes('一') && md.includes('二') && md.includes('三'));
}

console.log('\n[空输入]');
{
  eq('空 HTML', htmlToMarkdown(''), '');
  eq('只有空白', htmlToMarkdown('<p>   </p>'), '');
}

console.log('\n[真实正文形态：公众号图片消息]');
{
  const html =
    '<div id="js_content"><p>存好！Obsidian 全系列保姆指南。</p>' +
    '<p><img src="/api/v1/assets/abc" alt="" /></p>' +
    '<h2>一、为什么用它</h2><p>因为它快。</p></div>';
  const md = htmlToMarkdown(html);
  ok('正文文字在', md.includes('Obsidian 全系列保姆指南'));
  ok('图片在', md.includes('![](/api/v1/assets/abc)'));
  ok('二级标题在', md.includes('## 一、为什么用它'));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
