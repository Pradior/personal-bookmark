/**
 * AI 写作的自检（提示词 + 结果落地）
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/ai-writing.check.mts
 *
 * 这里测的是"结果怎么插进正文"，不是模型质量：
 *   - 替换选区时位置不能错
 *   - 追加/插入不能把原文吃掉
 *   - 模型的「好的，以下是…」与代码围栏要清掉
 */
import {
  AI_ACTIONS,
  applyAiResult,
  buildWritingPrompt,
  findAiAction,
  sanitizeResult,
} from '../lib/aiWriting';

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

console.log('\n[动作定义]');
{
  eq('五个动作', AI_ACTIONS.length, 5);
  const ids = AI_ACTIONS.map((a) => a.id);
  eq('id 就这些', ids, ['polish', 'summarize', 'continue', 'translate', 'todos']);
  ok('每个都有提示文案', AI_ACTIONS.every((a) => a.hint.length > 0));
  ok('每个都有 token 上限', AI_ACTIONS.every((a) => a.maxTokens > 0));
  eq('找不到返回 null', findAiAction('nope'), null);
  eq('润色是替换', findAiAction('polish')?.mode, 'replace');
  eq('摘要是插入开头', findAiAction('summarize')?.mode, 'prepend');
  eq('续写是追加', findAiAction('continue')?.mode, 'append');
}

console.log('\n[提示词]');
{
  const { system, user } = buildWritingPrompt({ action: 'polish', title: '我的笔记', text: '这段要润色' });
  ok('system 说了只输出结果', system.includes('只输出结果'));
  ok('system 禁止编造', system.includes('不要编造'));
  ok('user 带标题', user.includes('我的笔记'));
  ok('user 带正文', user.includes('这段要润色'));
  ok('空标题有兜底', buildWritingPrompt({ action: 'polish', title: '', text: 'x' }).user.includes('（无标题）'));
  ok('空正文也给出提示', buildWritingPrompt({ action: 'polish', title: 't', text: '  ' }).user.includes('（空）'));
}

console.log('\n[清洗模型输出]');
{
  eq('去掉代码围栏', sanitizeResult('```markdown\n内容\n```'), '内容');
  eq('去掉「好的，以下是…」', sanitizeResult('好的，以下是润色后的内容：\n\n正文'), '正文');
  eq('保留正常内容', sanitizeResult('正常的一段话'), '正常的一段话');
  eq('空串', sanitizeResult('   '), '');
  // 内容本身就是代码块时不能把围栏当外壳剥掉（这里外壳没有语言标记，会被当外壳）
  ok('真正的代码块内容保留', sanitizeResult('```\nconst a = 1\n```').includes('const a = 1'));
}

console.log('\n[润色：替换全文]');
{
  eq(
    '没选区就替换全文',
    applyAiResult({ content: '原文', action: 'polish', result: '润色后' }),
    '润色后',
  );
}

console.log('\n[润色：只替换选区]');
{
  const content = '第一段。\n\n第二段需要润色。\n\n第三段。';
  const out = applyAiResult({
    content,
    action: 'polish',
    result: '第二段润色完成。',
    selection: '第二段需要润色。',
  });
  eq('其它段落不动', out, '第一段。\n\n第二段润色完成。\n\n第三段。');
}

console.log('\n[选区不在正文里：不能乱插]');
{
  const content = '原文内容';
  const out = applyAiResult({
    content,
    action: 'polish',
    result: '新内容',
    selection: '根本不存在的选区',
  });
  // 找不到锚点就退化成"替换全文"，而不是把结果插到某个随机位置
  eq('退化为替换全文', out, '新内容');
}

console.log('\n[摘要：插到开头]');
{
  const out = applyAiResult({
    content: '# 标题\n\n正文。',
    action: 'summarize',
    result: '- 要点一\n- 要点二',
  });
  ok('摘要在最前面', out.startsWith('- 要点一'), out);
  ok('原文还在', out.includes('正文。'), out);
  ok('中间有空行分隔', out.includes('- 要点二\n\n# 标题'), out);
}

console.log('\n[续写/待办：追加到末尾]');
{
  const out = applyAiResult({ content: '原文。', action: 'continue', result: '继续写的内容。' });
  ok('原文在前', out.startsWith('原文。'), out);
  ok('续写在后', out.includes('继续写的内容。'), out);

  const todos = applyAiResult({ content: '原文。', action: 'todos', result: '- [ ] 一件待办' });
  ok('待办在末尾', todos.trimEnd().endsWith('- [ ] 一件待办'), todos);
}

console.log('\n[空原文]');
{
  eq(
    '空正文追加不产生前导空行',
    applyAiResult({ content: '', action: 'summarize', result: '- 要点' }),
    '- 要点',
  );
}

console.log('\n[模型返回空：不动原文]');
{
  eq('空结果', applyAiResult({ content: '原文', action: 'polish', result: '   ' }), '原文');
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
