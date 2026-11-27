/**
 * L1 规则分类的自检
 *
 *   pnpm --filter @pb/core check:classify
 *
 * 分类是"静默出错"最典型的场景：打错标签不会报错，用户也不会发现，
 * 只会觉得"标签没用"。所以边界（英文词边界、最多 3 个、不误伤）
 * 都要有断言。
 */
import { classify, DEFAULT_RULES } from '../src/classify.ts';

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

const base = {
  source: 'web' as const,
  url: 'https://example.com/post',
  siteName: null,
  title: null as string | null,
  contentText: '',
};

console.log('\n[标题关键词：权重最高]');
{
  const r = classify({ ...base, title: '用 Obsidian 搭建个人知识库' });
  eq('命中效率标签', r.tags, ['效率']);
  eq('记下了命中的规则名', r.hits[0]?.rule, '效率工具');
}

console.log('\n[域名匹配：GitHub 直接算编程]');
{
  const r = classify({ ...base, url: 'https://github.com/owner/repo', title: 'some repo' });
  eq('命中编程', r.tags, ['编程']);
  truthy('域名 5 分', (r.hits[0]?.score ?? 0) >= 5);
}

console.log('\n[英文词边界：AI 不该命中 SAID]');
{
  const r = classify({ ...base, title: 'He SAID nothing', contentText: 'the AI is fine' });
  // 正文里确实有 AI，但应当只因为正文命中而算 1 分（不加标题的 3 分）
  truthy('标题里的 SAID 没被当成 AI', r.hits.every((h) => h.score < 3 || h.rule !== 'AI / 大模型'));

  const none = classify({ ...base, title: 'SAID PROCESS' });
  eq('完全不相关时不打标签', none.tags, []);
}

console.log('\n[大写缩写也按词边界：CSS 不命中 PROCESS]');
{
  const r = classify({ ...base, title: 'PROCESSING 流水线' });
  eq('PROCESS 未命中编程', r.tags, []);
}

console.log('\n[中文关键词直接包含匹配]');
{
  const r = classify({ ...base, title: '大模型推理优化实践' });
  eq('命中 AI', r.tags, ['AI']);
}

console.log('\n[最多 3 个标签]');
{
  const r = classify({
    ...base,
    url: 'https://github.com/x/y',
    title: 'AI 大模型 编程 教程 设计 效率 Notion Obsidian',
    contentText: 'TypeScript React Docker',
  });
  truthy('标签不超过 3 个', r.tags.length <= 3);
  truthy('分数高的排前面', (r.hits[0]?.score ?? 0) >= (r.hits[1]?.score ?? 0));
}

console.log('\n[不自动建集合]');
{
  const r = classify({ ...base, title: 'AI 编程教程' });
  eq('默认规则不返回集合', r.collection, null);
}

console.log('\n[自定义集合规则能被采纳]');
{
  const rules = [
    {
      name: '收进技术合集',
      match: { titleAny: ['Vue'] },
      action: { tags: ['前端'], collection: '技术' },
    },
  ];
  const r = classify({ ...base, title: 'Vue 3 组合式 API' }, rules);
  eq('标签来自自定义规则', r.tags, ['前端']);
  eq('集合也带出来了', r.collection, '技术');
}

console.log('\n[sources 限定生效]');
{
  const rules = [
    {
      name: '只给小红书',
      match: { sources: ['xhs' as const], titleAny: ['旅行'] },
      action: { tags: ['旅行'] },
    },
  ];
  eq('公众号不命中', classify({ ...base, source: 'wechat', title: '旅行日记' }, rules).tags, []);
  eq('小红书命中', classify({ ...base, source: 'xhs', title: '旅行日记' }, rules).tags, ['旅行']);
}

console.log('\n[建表：每条默认规则都至少能被一句典型标题命中]');
{
  const samples: Record<string, string> = {
    'AI / 大模型': '大模型微调实践',
    编程开发: '前端工程化实践',
    效率工具: 'Obsidian 使用笔记',
    数码硬件: '新款显卡评测',
    设计: '配色方案设计',
    教程方法: '从零开始入门指南',
    健康: '睡眠质量改善',
    理财: '基金定投策略',
  };

  for (const rule of DEFAULT_RULES) {
    const title = samples[rule.name];
    if (!title) continue;
    const r = classify({ ...base, title });
    const tag = rule.action.tags?.[0];
    truthy(`「${rule.name}」能被「${title}」命中`, Boolean(tag && r.tags.includes(tag)));
  }
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
