/**
 * L3 LLM 打标的网络调用
 *
 * 只在 LLM_CLASSIFY=true 且配了 DEEPSEEK_API_KEY 时启用。
 * 默认**关闭**：每次采集都会产生一次 API 调用，
 * 不打招呼就花用户的钱不合适 —— 要开就显式开。
 */
import { buildClassifyPrompt, parseClassifyResponse, type LlmTagInput, type LlmTagResult } from './llmClassify';

export type LlmConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

export function readLlmConfig(): LlmConfig | null {
  if (process.env.LLM_CLASSIFY !== 'true') return null;
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return null;

  return {
    apiKey,
    baseUrl: (process.env.LLM_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: process.env.LLM_MODEL ?? 'deepseek-chat',
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 20_000),
  };
}

/**
 * 调用 chat completions 拿标签。
 *
 * 失败一律返回 null：LLM 是"锦上添花"，挂了不该影响采集。
 */
export async function classifyWithLlm(
  input: LlmTagInput,
  config: LlmConfig,
): Promise<LlmTagResult | null> {
  const { system, user } = buildClassifyPrompt(input);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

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
        temperature: 0,
        max_tokens: 120,
        // 要求纯 JSON，省掉解析时的猜测
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      console.warn(`[llm] 调用失败 HTTP ${res.status}: ${body}`);
      return null;
    }

    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    const parsed = parseClassifyResponse(content);
    if (!parsed) {
      console.warn(`[llm] 返回无法解析，忽略：${content.slice(0, 120)}`);
      return null;
    }
    return parsed;
  } catch (err) {
    console.warn(`[llm] 调用异常: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
