/**
 * L3 LLM 打标的纯逻辑自检
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/check-llm.mts
 *
 * 只测拼装与解析，不发网络请求。
 * 解析是这个功能里唯一会静默出错的地方：模型会加代码围栏、会补解释、
 * 会返回非法 JSON —— 这些是常态，不是异常。
 */
process.env.DATABASE_URL ??= 'postgres://user:pass@127.0.0.1:5432/db';

const { buildClassifyPrompt, parseClassifyResponse, extractJsonObject, LLM_TAG_VOCAB } =
  await import('../apps/worker/src/llmClassify.ts');
const { readLlmConfig } = await import('../apps/worker/src/llmClient.ts');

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

console.log('\n[提示词：约束词表与输出格式]');
{
  const { system, user } = buildClassifyPrompt({
    title: '用 Obsidian 搭建知识库',
    siteName: '公众号',
    author: '某人',
    contentText: '正文内容'.repeat(500),
  });

  ok('系统提示里列了词表', LLM_TAG_VOCAB.every((t) => system.includes(t)));
  ok('要求只输出 JSON', system.includes('只输出 JSON'));
  ok('给了兜底标签', system.includes('其他'));
  ok('用户提示带标题', user.includes('用 Obsidian 搭建知识库'));
  ok('用户提示带来源与作者', user.includes('公众号') && user.includes('某人'));
  // 正文只喂前 1500 字，避免长文浪费 token
  ok('正文被截断', user.length < 2000, user.length);
}

console.log('\n[正文为空时不崩]');
{
  const { user } = buildClassifyPrompt({
    title: null,
    siteName: null,
    author: null,
    contentText: '',
  });
  ok('标注了无正文', user.includes('(无正文)'));
  ok('标注了无标题', user.includes('(无)'));
}

console.log('\n[解析：干净的 JSON]');
{
  const r = parseClassifyResponse('{"tags":["AI","编程"],"reason":"讲大模型开发"}');
  eq('标签正确', r?.tags, ['AI', '编程']);
  eq('理由正确', r?.reason, '讲大模型开发');
}

console.log('\n[解析：带代码围栏]');
{
  const r = parseClassifyResponse('```json\n{"tags":["效率"],"reason":"工具"}\n```');
  eq('围栏被剥掉', r?.tags, ['效率']);
}

console.log('\n[解析：前后有解释性文字]');
{
  const r = parseClassifyResponse(
    '好的，这是分类结果：{"tags":["数码"],"reason":"硬件评测"} 希望对你有帮助。',
  );
  eq('抠出 JSON', r?.tags, ['数码']);
}

console.log('\n[解析：括号配对被字符串里的括号干扰]');
{
  const r = parseClassifyResponse('{"tags":["设计"],"reason":"讲了 {花括号} 的用法"}');
  eq('字符串内的括号不影响配对', r?.tags, ['设计']);
}

console.log('\n[解析：词表外的标签被丢掉]');
{
  const r = parseClassifyResponse('{"tags":["技术","AI","科技"],"reason":"x"}');
  eq('只留词表内的', r?.tags, ['AI']);
}

console.log('\n[解析：全部是词表外 → 当作没有建议]');
{
  eq('返回 null', parseClassifyResponse('{"tags":["技术","科技"],"reason":"x"}'), null);
}

console.log('\n[解析：非法/缺字段/空]');
{
  eq('非法 JSON', parseClassifyResponse('{tags: AI}'), null);
  eq('没有 tags 字段', parseClassifyResponse('{"reason":"x"}'), null);
  eq('tags 不是数组', parseClassifyResponse('{"tags":"AI"}'), null);
  eq('空字符串', parseClassifyResponse(''), null);
  eq('纯文本没有 JSON', parseClassifyResponse('我觉得这是 AI 类'), null);
  eq('截断的 JSON', parseClassifyResponse('{"tags":["AI"'), null);
}

console.log('\n[解析：去重与上限 3 个]');
{
  const r = parseClassifyResponse('{"tags":["AI","AI","编程","效率","设计"],"reason":""}');
  eq('去重且最多 3 个', r?.tags, ['AI', '编程', '效率']);
}

console.log('\n[解析：tags 里混入非字符串]');
{
  const r = parseClassifyResponse('{"tags":["AI",123,null,"编程"],"reason":""}');
  eq('非字符串被跳过', r?.tags, ['AI', '编程']);
}

console.log('\n[extractJsonObject：直接的边界情况]');
{
  eq('嵌套对象', extractJsonObject('{"a":{"b":1}}'), '{"a":{"b":1}}');
  eq('转义引号', extractJsonObject('{"a":"he said \\"hi\\""}'), '{"a":"he said \\"hi\\""}');
  eq('没有对象', extractJsonObject('no json here'), null);
}

console.log('\n[配置：默认关闭]');
{
  delete process.env.LLM_CLASSIFY;
  delete process.env.DEEPSEEK_API_KEY;
  eq('两个都没配时不启用', readLlmConfig(), null);

  process.env.LLM_CLASSIFY = 'true';
  eq('只开开关没 key 也不启用', readLlmConfig(), null);

  process.env.DEEPSEEK_API_KEY = 'sk-test';
  const cfg = readLlmConfig();
  ok('都配了才启用', cfg !== null);
  eq('默认模型', cfg?.model, 'deepseek-chat');
  eq('默认地址去掉了尾斜杠', cfg?.baseUrl, 'https://api.deepseek.com');

  process.env.LLM_CLASSIFY = 'false';
  eq('显式关闭时即使有 key 也不启用', readLlmConfig(), null);

  delete process.env.LLM_CLASSIFY;
  delete process.env.DEEPSEEK_API_KEY;
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
