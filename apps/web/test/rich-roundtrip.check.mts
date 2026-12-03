/**
 * 富文本往返的自检（Markdown → HTML → Markdown）
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/rich-roundtrip.check.mts
 *
 * 富文本编辑器只在"编辑态"用 HTML，**存的还是 Markdown**：
 *   content_md --mdToHtml--> TipTap --htmlToMarkdown--> content_md
 *
 * 这个往返会丢东西（嵌套列表会被压平），所以必须把"不能丢的"钉死：
 * 文字、标题、列表项、引用、代码、链接、图片、粗体斜体。
 */
import { mdToHtml } from '@pb/core/markdown';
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

/** 往返一次 */
function roundtrip(md: string): string {
  return htmlToMarkdown(mdToHtml(md));
}

function keeps(label: string, md: string, mustKeep: string[]): void {
  const back = roundtrip(md);
  const missing = mustKeep.filter((piece) => !back.includes(piece));
  ok(label, missing.length === 0, { back, missing });
}

console.log('\n[标题]');
{
  keeps('一级标题', '# 标题甲', ['# 标题甲']);
  keeps('二级标题', '## 小节', ['## 小节']);
  // 标题带 id 也要能往返（id 不该跑到文本里）
  const back = roundtrip('# 标题甲');
  ok('id 不污染文本', back.startsWith('# 标题甲') && !back.includes('id='), back);
}

console.log('\n[段落与强调]');
{
  keeps('粗体', '**重要**', ['**重要**']);
  keeps('斜体', '*强调*', ['*强调*']);
  keeps('整段文字', '这是一段普通文字。', ['这是一段普通文字。']);
}

console.log('\n[列表]');
{
  const back = roundtrip('- 第一\n- 第二');
  ok('列表项都在', back.includes('第一') && back.includes('第二'), back);
  ok('变成 - 前缀', back.includes('- 第一'), back);
}

console.log('\n[引用]');
{
  keeps('引用', '> 一句引用', ['> 一句引用']);
}

console.log('\n[代码块]');
{
  const back = roundtrip('```\nconst a = 1 < 2;\n```');
  ok('有围栏', back.includes('```'), back);
  ok('内容没坏', back.includes('1 < 2'), back);
}

console.log('\n[行内代码]');
{
  keeps('反引号', '用 `pnpm` 跑', ['`pnpm`']);
}

console.log('\n[链接与图片]');
{
  const back = roundtrip('[点我](https://a.b)');
  ok('链接保住', back.includes('https://a.b') && back.includes('点我'), back);

  const img = roundtrip('![图](/api/v1/assets/abc)');
  ok('图片保住', img.includes('/api/v1/assets/abc'), img);
  ok('图片语法是 ![]()', img.includes('!['), img);
}

console.log('\n[TipTap 的真实输出形态]');
{
  // TipTap 的 HTML 是 <p> 包 <strong>，列表项里也有 <p>
  const tiptapHtml = '<p>普通<strong>粗</strong>文本</p><h2>标题</h2><ul><li><p>项一</p></li><li><p>项二</p></li></ul>';
  const back = htmlToMarkdown(tiptapHtml);
  ok('粗体', back.includes('**粗**'), back);
  ok('标题', back.includes('## 标题'), back);
  ok('列表项', back.includes('项一') && back.includes('项二'), back);
  ok('没有残留 li 标签', !back.includes('<li'), back);
}

console.log('\n[空文档]');
{
  ok('空串', roundtrip('') === '');
  // 注意：这里直接喂 HTML（roundtrip 的入参是 Markdown，空段落那种是 TipTap 的输出）
  ok('只有空段落', htmlToMarkdown('<p></p>') === '');
  ok('空段落加空格', htmlToMarkdown('<p>   </p>') === '');
}

console.log('\n[不丢内容：长文本完整性]');
{
  const md = ['# 标题', '', '第一段。', '', '- a', '- b', '', '> 引用', '', '结尾。'].join('\n');
  const back = roundtrip(md);
  for (const piece of ['标题', '第一段。', 'a', 'b', '引用', '结尾。']) {
    ok(`保留「${piece}」`, back.includes(piece), back);
  }
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
