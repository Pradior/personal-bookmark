/**
 * 512 维轻量本地语义向量（零外部模型依赖，开箱即用配合 pgvector vector(512)）
 *
 * 思路：中英文混合特征哈希（Signed Random Projection / Feature Hashing）
 *   - 中文连续字 1-gram + 2-gram + 3-gram（天然捕捉词组与近义短语）
 *   - 英文/数字词元 + 3-gram 字符片（捕捉词形变化与前缀）
 *   - 标题权重 2.6，标签权重 2.2，摘要/正文权重 1.0，最终做 L2 归一化
 *
 * 若用户额外配置了 EMBEDDING_API_URL + EMBEDDING_API_KEY + EMBEDDING_MODEL，
 * 调用方可优先使用云端神经嵌入，否则自动退回本函数，保证语义检索与相似推荐随时可用。
 */

export const EMBEDDING_DIM = 512;

function fnv1a(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function addToken(vec: Float64Array, token: string, weight: number): void {
  if (!token) return;
  const h1 = fnv1a(token, 0x811c9dc5);
  const h2 = fnv1a(token, 0x9e3779b1);
  const idx = h1 & (EMBEDDING_DIM - 1);
  const sign = (h2 & 1) === 0 ? 1 : -1;
  vec[idx] = (vec[idx] ?? 0) + sign * weight;
}

function feedText(vec: Float64Array, raw: string, weight: number): void {
  const clean = (raw ?? '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, ' ')
    .trim();
  if (!clean) return;

  // 1) 英文/数字词元 + 3-gram
  const latin = clean.match(/[a-z0-9]{2,24}/g) ?? [];
  for (const w of latin) {
    addToken(vec, `w:${w}`, weight);
    if (w.length >= 4) {
      for (let i = 0; i <= w.length - 3; i += 1) {
        addToken(vec, `c3:${w.slice(i, i + 3)}`, weight * 0.45);
      }
    }
  }

  // 2) 中文连续片段：1-gram + 2-gram + 3-gram
  const cjkRuns = clean.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length; i += 1) {
      addToken(vec, `z1:${run[i]}`, weight * 0.35);
      if (i + 1 < run.length) {
        addToken(vec, `z2:${run.slice(i, i + 2)}`, weight * 1.15);
      }
      if (i + 2 < run.length) {
        addToken(vec, `z3:${run.slice(i, i + 3)}`, weight * 0.8);
      }
    }
  }
}

export function buildLocalEmbedding(input: {
  title?: string | null;
  tags?: string[];
  excerpt?: string | null;
  text?: string | null;
}): number[] | null {
  const vec = new Float64Array(EMBEDDING_DIM);
  if (input.title) feedText(vec, input.title.slice(0, 300), 2.6);
  if (input.tags?.length) feedText(vec, input.tags.join(' '), 2.2);
  if (input.excerpt) feedText(vec, input.excerpt.slice(0, 800), 1.4);
  if (input.text) feedText(vec, input.text.slice(0, 6000), 1.0);

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIM; i += 1) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  if (normSq === 0) return null;

  const inv = 1 / Math.sqrt(normSq);
  const out: number[] = new Array(EMBEDDING_DIM);
  for (let i = 0; i < EMBEDDING_DIM; i += 1) {
    out[i] = Math.round((vec[i] ?? 0) * inv * 10000) / 10000;
  }
  return out;
}

export function vectorToSqlLiteral(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}
