/**
 * AI 写作的网络调用
 *
 * 与 L3 打标（worker 里的 classifyWithLlm）区别：
 *   - 打标是「采集时自动跑」，所以有自己的开关 LLM_CLASSIFY
 *   - 写作是「用户点一下才跑」，开关独立：LLM_WRITE
 *
 * 共用同一套凭证（DEEPSEEK_API_KEY / LLM_BASE_URL / LLM_MODEL），
 * 少一套配置就少一处出错。
 */
import { buildWritingPrompt, sanitizeResult, type AiAction } from './aiWriting';

export type WriteConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

/** 没配置时返回 null，调用方据此回 503 并给出开通指引 */
export function readWriteConfig(): WriteConfig | null {
  if (process.env.LLM_WRITE !== 'true') return null;
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) return null;

  return {
    apiKey,
    baseUrl: (process.env.LLM_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    model: process.env.LLM_MODEL ?? 'deepseek-chat',
    timeoutMs: Number(process.env.LLM_WRITE_TIMEOUT_MS ?? 60_000),
  };
}

export type WriteResult = { result: string; model: string };

/**
 * 跑一次写作任务。
 *
 * 失败抛错（而不是像打标那样返回 null）：这是用户主动点的，
 * 必须让他在界面上看到失败原因，不能静默什么都没发生。
 */
export async function runWritingTask(
  input: { action: AiAction; title: string; text: string },
  config: WriteConfig,
): Promise<WriteResult> {
  const { system, user } = buildWritingPrompt(input);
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
        temperature: input.action === 'polish' || input.action === 'translate' ? 0.3 : 0.7,
        max_tokens: 3500,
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
    const raw = body.choices?.[0]?.message?.content ?? '';
    const result = sanitizeResult(raw);
    if (!result) throw new Error('模型返回了空内容');

    return { result, model: body.model ?? config.model };
  } finally {
    clearTimeout(timer);
  }
}
