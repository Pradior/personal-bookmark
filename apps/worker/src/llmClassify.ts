/**
 * L3：用 LLM 给内容打标签（纯逻辑部分）
 *
 * 单独拆出来的原因：**解析 LLM 的返回是这个功能里唯一会静默出错的地方**。
 * 模型会加代码围栏、会补一句解释、会返回非法 JSON —— 这些都是常态，
 * 不是异常。解析失败就当"这次没建议"，绝不能把半截字符串当标签写进库。
 *
 * 网络调用在 apps/worker/src/llmClient.ts，这里只做无副作用的拼装与解析。
 */

/** 允许的标签词表。约束模型只用这些词，避免每次冒出"技术/科技/IT"三个近义标签 */
export const LLM_TAG_VOCAB = [
  'AI',
  '编程',
  '效率',
  '数码',
  '设计',
  '教程',
  '健康',
  '理财',
  '生活',
  '阅读',
  '职场',
  '其他',
] as const;

export type LlmTagInput = {
  title: string | null;
  siteName: string | null;
  author: string | null;
  contentText: string;
};

/** 正文只喂前这么多字：分类不需要全文，也省 token */
const EXCERPT_CHARS = 1500;

export function buildClassifyPrompt(input: LlmTagInput): {
  system: string;
  user: string;
} {
  const excerpt = (input.contentText ?? '').replace(/\s+/g, ' ').trim().slice(0, EXCERPT_CHARS);

  const system = [
    '你是一个内容分类助手。给用户收藏的文章打 1-3 个标签。',
    `只能从这些标签里选：${LLM_TAG_VOCAB.join('、')}。`,
    '要求：',
    '1. 只输出 JSON，不要任何解释、不要代码围栏。',
    '2. 格式：{"tags":["标签1","标签2"],"reason":"一句话理由"}',
    '3. tags 里只能是上面词表中的词，1-3 个，按相关性从高到低。',
    '4. 实在判断不了就返回 {"tags":["其他"],"reason":"信息不足"}。',
  ].join('\n');

  const user = [
    `标题：${input.title ?? '(无)'}`,
    `来源：${input.siteName ?? '(未知)'}${input.author ? ` / ${input.author}` : ''}`,
    `正文节选：${excerpt || '(无正文)'}`,
  ].join('\n');

  return { system, user };
}

export type LlmTagResult = {
  tags: string[];
  reason: string;
};

/** 去掉 ```json ... ``` 之类的围栏 */
function stripFences(raw: string): string {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced?.[1] ?? raw).trim();
}

/**
 * 从模型回复里抠出第一个完整的 JSON 对象。
 *
 * 不用 `raw.indexOf('{')` + `lastIndexOf('}')` 那种粗暴方式：
 * 回复里常有"例如 {\"tags\":...}"这种说明性文字，粗暴截取会拼出非法 JSON。
 * 这里按括号配对扫描（跳过字符串内的括号）。
 */
export function extractJsonObject(raw: string): string | null {
  const text = stripFences(raw ?? '');
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return null;
}

/**
 * 解析模型回复。任何一步不对都返回 null —— 宁可不打标签，
 * 也不要把"tags: ['标签1','标签2']"这种占位符写进用户的标签体系。
 */
export function parseClassifyResponse(raw: string): LlmTagResult | null {
  const json = extractJsonObject(raw);
  if (!json) return null;

  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }

  if (typeof data !== 'object' || data === null) return null;
  const obj = data as { tags?: unknown; reason?: unknown };
  if (!Array.isArray(obj.tags)) return null;

  const vocab = new Set<string>(LLM_TAG_VOCAB);
  const tags: string[] = [];

  for (const item of obj.tags) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    // 只接受词表内的词：模型偶尔会自造近义词，那些标签没有检索价值
    if (!vocab.has(name)) continue;
    if (!tags.includes(name)) tags.push(name);
    if (tags.length >= 3) break;
  }

  if (tags.length === 0) return null;

  const reason =
    typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 120) : '';

  return { tags, reason };
}
