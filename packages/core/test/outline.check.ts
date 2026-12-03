/**
 * 大纲 / 思维导图 / slug 的自检
 *
 *   node node_modules/tsx/dist/cli.mjs packages/core/test/outline.check.ts
 *
 * 重点：代码块里的 `# 注释` 不能被当成标题（否则 YAML/Python 笔记的目录会爆）。
 */
import { mdToMindmap, countMindmapNodes, outlineOf } from '../src/outline.ts';
import { slugify, uniqueSlug } from '../src/slug.ts';
import { mdToHtml } from '../src/markdown.ts';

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

console.log('\n[slug]');
{
  eq('英文转小写连字符', slugify('Hello World'), 'hello-world');
  eq('中文保留', slugify('第一章 开始'), '第一章-开始');
  eq('去标点', slugify('A: B, C!'), 'a-b-c');
  eq('空串', slugify('   '), '');
  ok('超长截断', slugify('a'.repeat(200)).length <= 60);
}

console.log('\n[slug 去重]');
{
  const used = new Set<string>();
  eq('第一个', uniqueSlug('a', used), 'a');
  eq('第二个加 2', uniqueSlug('a', used), 'a-2');
  eq('第三个加 3', uniqueSlug('a', used), 'a-3');
  const used2 = new Set<string>();
  eq('空标题兜底', uniqueSlug('', used2), 'section');
}

console.log('\n[大纲]');
{
  const md = ['# 一', '正文', '## 1.1', '### 1.1.1', '# 二'].join('\n');
  const items = outlineOf(md);
  eq('数量', items.length, 4);
  eq('层级', items.map((i) => i.level), [1, 2, 3, 1]);
  eq('文本', items.map((i) => i.text), ['一', '1.1', '1.1.1', '二']);
  eq('行号', items.map((i) => i.line), [0, 2, 3, 4]);
  eq('id 与文本一致', items[0]?.id, '一');
}

console.log('\n[大纲：代码块里的 # 不算标题]');
{
  const md = ['# 真标题', '```python', '# 这是注释', '```', '## 也是真标题'].join('\n');
  const items = outlineOf(md);
  eq('只认两个', items.length, 2);
  eq('文本', items.map((i) => i.text), ['真标题', '也是真标题']);
}

console.log('\n[大纲：同名标题 id 不冲突]');
{
  const items = outlineOf('# A\n## B\n## B');
  eq('第二个 B 加后缀', items.map((i) => i.id), ['a', 'b', 'b-2']);
}

console.log('\n[大纲 id 与渲染出的 heading id 一致]');
{
  const md = '# 第一章\n## 小结';
  const html = mdToHtml(md);
  const ids = [...html.matchAll(/<h\d id="([^"]+)"/g)].map((m) => m[1]);
  eq('渲染的 id', ids, outlineOf(md).map((i) => i.id));
}

console.log('\n[思维导图]');
{
  const md = ['# 一', '- a', '- b', '## 1.1', '- c'].join('\n');
  const tree = mdToMindmap(md, '我的笔记');
  eq('根是标题', tree.text, '我的笔记');
  eq('根只有两个子（一 与 1.1 的父级关系）', tree.children.length, 1);
  eq('一级节点', tree.children[0]?.text, '一');
  // 一 下面：a、b、1.1
  eq('一级节点子项', tree.children[0]?.children.map((c) => c.text), ['a', 'b', '1.1']);
  // 1.1 下面：c
  const sub = tree.children[0]?.children.find((c) => c.text === '1.1');
  eq('1.1 下面有 c', sub?.children.map((c) => c.text), ['c']);
}

console.log('\n[思维导图：层级跳跃不炸]');
{
  const tree = mdToMindmap('# 一\n### 三\n- x', 'r');
  eq('h1 后直接 h3 仍挂在 h1 下', tree.children[0]?.children.map((c) => c.text), ['三']);
}

console.log('\n[思维导图：代码块里的列表不算分支]');
{
  const tree = mdToMindmap('# 一\n```\n- 不该出现\n```', 'r');
  eq('没有子项', tree.children[0]?.children.length, 0);
}

console.log('\n[节点计数]');
{
  const tree = mdToMindmap('# 一\n- a\n- b', 'r');
  eq('根 + 一 + a + b', countMindmapNodes(tree), 4);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
