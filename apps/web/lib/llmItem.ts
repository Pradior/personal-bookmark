/**
 * 文章级 AI 理解：自动摘要 + 要点速览（TL;DR）+ 针对文章提问（Chat with Article）
 *
 * 共用 DEEPSEEK_API_KEY / OPENAI_API_KEY + LLM_BASE_URL + LLM_MODEL，
 * 只要配了 API Key 即可由用户按需触发，不会在后台悄悄产生费用。
 */

export type ItemAiConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

export function readItemAiConfig(): ItemAiConfig | null {
  const apiKey = (process.env.DEEPSEEK_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
  if (!apiKey) return null;

  return {
    apiKey,
    baseUrl: (process.env.LLM_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: process.env.LLM_MODEL ?? 'deepseek-chat',
    timeoutMs: Number(process.env.LLM_WRITE_TIMEOUT_MS ?? 60_000),
  };
}

export type ArticleSummaryResult = {
  summary: string;
  keyPoints: string[];
  model: string;
};

export async function summarizeArticle(
  input: {
    title: string | null;
    author: string | null;
    siteName: string | null;
    text: string;
  },
  config: ItemAiConfig,
): Promise<ArticleSummaryResult> {
  const excerpt = input.text.slice(0, 14_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  const system = [
    '你是一个精准的中文阅读助手。请根据用户提供的文章内容，提炼一份高信息密度的结构化总结。',
    '严格只返回 JSON 对象，字段如下：',
    '{"summary": "2~3 句简明核心摘要（不超过 180 字）", "keyPoints": ["要点1", "要点2", "要点3"]}',
    '要求：keyPoints 给 3~5 条，每条 15~50 字，直击观点、方法或结论，不要空话套话。',
  ].join('\n');

  const user = [
    input.title ? `标题：${input.title}` : '',
    input.author ? `作者：${input.author}` : '',
    input.siteName ? `来源：${input.siteName}` : '',
    '',
    '正文：',
    excerpt,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.2,
        max_tokens: 900,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`模型返回 ${res.status}：${detail.slice(0, 200)}`);
    }

    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      model?: string;
    };
    const raw = (body.choices?.[0]?.message?.content ?? '').trim();
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();

    let summary = '';
    let keyPoints: string[] = [];

    try {
      const parsed = JSON.parse(cleaned) as { summary?: unknown; keyPoints?: unknown };
      if (typeof parsed.summary === 'string') summary = parsed.summary.trim();
      if (Array.isArray(parsed.keyPoints)) {
        keyPoints = parsed.keyPoints
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim())
          .slice(0, 6);
      }
    } catch {
      summary = cleaned.slice(0, 300);
    }

    if (!summary && keyPoints.length === 0) {
      throw new Error('模型返回了空摘要');
    }

    return {
      summary,
      keyPoints,
      model: body.model ?? config.model,
    };
  } finally {
    clearTimeout(timer);
  }
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export async function askArticle(
  input: {
    title: string | null;
    text: string;
    question: string;
    history?: ChatTurn[];
  },
  config: ItemAiConfig,
): Promise<{ answer: string; model: string }> {
  const excerpt = input.text.slice(0, 14_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  const system = [
    '你是用户的个人知识库阅读助手。请严格基于下方文章内容回答用户提问；若文章未提及，请直接说明“文中未提及”再补充简要背景。回答简洁清晰、分点表达。',
    '',
    input.title ? `【文章标题】${input.title}` : '',
    '【文章正文】',
    excerpt,
  ]
    .filter(Boolean)
    .join('\n');

  const recentHistory = (input.history ?? []).slice(-6).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 1500),
  }));

  try {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: system },
          ...recentHistory,
          { role: 'user', content: input.question },
        ],
        temperature: 0.35,
        max_tokens: 1500,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`模型返回 ${res.status}：${detail.slice(0, 200)}`);
    }

    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      model?: string;
    };
    const answer = (body.choices?.[0]?.message?.content ?? '').trim();
    if (!answer) throw new Error('模型返回了空内容');

    return { answer, model: body.model ?? config.model };
  } finally {
    clearTimeout(timer);
  }
}
