/**
 * Markdown 渲染的自检
 *
 *   pnpm --filter @pb/core check:markdown
 *
 * 重点是**安全**与**不丢内容**：
 *   - 自己写渲染器的最大风险是 XSS（用户/剪藏内容里带 <script>）
 *   - 其次是"某种语法没渲染出来，内容整段消失"
 */
import {
  countMdWords,
  extractInlineTags,
  mdExcerpt,
  mdToHtml,
  mdToText,
} from '../src/markdown.ts';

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

console.log('\n[标题]');
{
  // 标题带 id（章节导航靠它跳转），id 由 slugify 生成
  eq('h1', mdToHtml('# 标题'), '<h1 id="标题">标题</h1>');
  eq('h3', mdToHtml('### 小节'), '<h3 id="小节">小节</h3>');
  ok('h6', /^<h6 id="[^"]+">六级<\/h6>$/.test(mdToHtml('###### 六级')));
}

console.log('\n[行内样式]');
{
  eq('粗体', mdToHtml('**粗**'), '<p><strong>粗</strong></p>');
  eq('斜体', mdToHtml('*斜*'), '<p><em>斜</em></p>');
  eq('删除线', mdToHtml('~~删~~'), '<p><del>删</del></p>');
  eq('行内代码', mdToHtml('`code`'), '<p><code>code</code></p>');
  ok('粗体里的星号不误伤', mdToHtml('**a*b**').includes('<strong>a*b</strong>'));
}

console.log('\n[安全性：不能出现未转义的标签]');
{
  const html = mdToHtml('<script>alert(1)</script>');
  ok('尖括号被转义', html.includes('&lt;script&gt;'), html);
  ok('没有真实的 script 标签', !/<script/i.test(html));

  const img = mdToHtml('![x](javascript:alert(1))');
  // 图片地址不做协议白名单（浏览器不会执行 javascript: 的 img src），
  // 但绝不能从 alt/地址里跑出标签
  ok('图片 alt 被转义', !img.includes('<script'), img);

  const attr = mdToHtml('[a](x" onmouseover="alert(1))');
  ok('链接地址里的引号被转义', !attr.includes('onmouseover="'), attr);

  // 协议白名单：javascript: / data: 一律丢掉链接，只留文字
  const js = mdToHtml('[点我](javascript:alert(1))');
  ok('javascript: 链接不生成 a 标签', !js.includes('<a '), js);
  ok('但保留文字', js.includes('点我'), js);

  const dataImg = mdToHtml('![x](data:text/html,<script>alert(1)</script>)');
  ok('data: 图片被丢弃', !dataImg.includes('<img'), dataImg);

  // 地址里塞引号试图逃逸属性
  const escape = mdToHtml('[a](https://a.b/"onmouseover="x)');
  ok('地址里的引号被转义为实体', escape.includes('&quot;') || !escape.includes('<a '), escape);
  ok('不会生成 onmouseover 属性', !/onmouseover=\\?"/.test(escape), escape);
}

console.log('\n[代码块]');
{
  const html = mdToHtml('```js\nconst a = 1 < 2;\n```');
  ok('有 pre/code', html.includes('<pre><code class="language-js">'), html);
  ok('内容被转义', html.includes('1 &lt; 2'), html);
  ok('没有行内的 <p> 包裹', !html.includes('<p>&lt;'), html);
}

console.log('\n[未闭合的代码块不吞内容]');
{
  const html = mdToHtml('```\n没结尾');
  ok('仍然渲染出 code', html.includes('<code>'), html);
  ok('内容还在', html.includes('没结尾'), html);
}

console.log('\n[列表]');
{
  eq('无序列表', mdToHtml('- a\n- b'), '<ul>\n<li>a</li>\n<li>b</li>\n</ul>');
  eq('有序列表', mdToHtml('1. a\n2. b'), '<ol>\n<li>a</li>\n<li>b</li>\n</ol>');
  // 列表后接段落，列表必须闭合
  const mixed = mdToHtml('- a\n\n段落');
  ok('列表闭合', mixed.includes('</ul>') && mixed.includes('<p>段落</p>'), mixed);
}

console.log('\n[引用与分割线]');
{
  eq('引用', mdToHtml('> 引用'), '<blockquote>引用</blockquote>');
  eq('分割线', mdToHtml('---'), '<hr />');
}

console.log('\n[段落与换行]');
{
  eq('两行同段用 br', mdToHtml('第一行\n第二行'), '<p>第一行<br />第二行</p>');
  eq('空行分段', mdToHtml('段一\n\n段二'), '<p>段一</p>\n<p>段二</p>');
  eq('空输入', mdToHtml(''), '');
  eq('只有空白', mdToHtml('   \n\n '), '');
}

console.log('\n[链接与图片]');
{
  ok(
    '链接带 target=_blank',
    mdToHtml('[点我](https://a.b)').includes('href="https://a.b" target="_blank"'),
  );
  ok('图片带 loading=lazy', mdToHtml('![图](https://a.b/x.png)').includes('loading="lazy"'));
}

console.log('\n[mdToText：摘要与搜索用]');
{
  eq('去掉标记', mdToText('# 标题\n**粗** 和 `code`'), '标题 粗 和 code');
  eq(
    '去掉图片与链接地址',
    mdToText('看图 ![x](https://a/x.png) 和 [链接](https://b)'),
    '看图 和 链接',
  );
  eq('代码块整体去掉', mdToText('前\n```\ncode\n```\n后'), '前 后');
}

console.log('\n[字数统计]');
{
  eq('中文按字', countMdWords('你好世界'), 4);
  eq('英文按词', countMdWords('hello world'), 2);
  eq('混合', countMdWords('你好 world'), 3);
  eq('空', countMdWords(''), 0);
}

console.log('\n[摘要截断]');
{
  ok('超长加省略号', mdExcerpt('字'.repeat(200), 50).endsWith('…'));
  ok('短的不加', !mdExcerpt('短', 50).endsWith('…'));
}

console.log('\n[行内标签抽取]');
{
  eq('抽一个', extractInlineTags('今天 #读书 了'), ['读书']);
  eq('抽多个', extractInlineTags('#a 和 #b'), ['a', 'b']);
  eq('标题不算标签', extractInlineTags('# 这是标题'), []);
  eq('去重', extractInlineTags('#a #a'), ['a']);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
