'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

type SimilarItem = {
  id: string;
  title: string | null;
  siteName: string | null;
  source: string;
  similarity: number;
};

type ChatTurn = { role: 'user' | 'assistant'; content: string };

type Props = {
  itemId: string;
  initialSummary?: string | null;
  initialKeyPoints?: string[];
};

const QUICK_QUESTIONS = [
  '这篇文章的核心结论是什么？',
  '有哪些可以直接落地的方法或步骤？',
  '文中存在哪些前提假设或局限？',
];

/**
 * 文章智能面板：AI 摘要/要点速览 + 针对文章提问 + pgvector 相似推荐 + 一键转存笔记
 */
export default function ItemAiPanel({
  itemId,
  initialSummary = null,
  initialKeyPoints = [],
}: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<'summary' | 'ask' | 'similar'>('summary');
  const [open, setOpen] = useState(Boolean(initialSummary || initialKeyPoints.length > 0));

  const [summary, setSummary] = useState<string | null>(initialSummary);
  const [keyPoints, setKeyPoints] = useState<string[]>(initialKeyPoints);
  const [sumLoading, setSumLoading] = useState(false);
  const [sumError, setSumError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  const [similar, setSimilar] = useState<SimilarItem[] | null>(null);
  const [simLoading, setSimLoading] = useState(false);

  const [noteBusy, setNoteBusy] = useState(false);

  useEffect(() => {
    setSummary(initialSummary ?? null);
    setKeyPoints(initialKeyPoints ?? []);
    setOpen(Boolean(initialSummary || (initialKeyPoints && initialKeyPoints.length > 0)));
    setTurns([]);
    setSumError(null);
    setAskError(null);
    setSimilar(null);
  }, [itemId, initialSummary, initialKeyPoints]);

  useEffect(() => {
    if (!open || tab !== 'similar' || similar !== null || simLoading) return;
    setSimLoading(true);
    fetch(`/api/v1/items/${itemId}/similar`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((data: { items?: SimilarItem[] }) => setSimilar(data.items ?? []))
      .catch(() => setSimilar([]))
      .finally(() => setSimLoading(false));
  }, [itemId, open, simLoading, similar, tab]);

  async function runSummarize(force = false) {
    if (sumLoading) return;
    setSumLoading(true);
    setSumError(null);
    setOpen(true);
    setTab('summary');
    try {
      const res = await fetch(`/api/v1/items/${itemId}/ai`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'summarize', force }),
      });
      const data = (await res.json().catch(() => null)) as
        | { summary?: string; keyPoints?: string[]; error?: { message?: string } }
        | null;
      if (!res.ok) {
        setSumError(data?.error?.message ?? `生成失败（HTTP ${res.status}）`);
        return;
      }
      setSummary(data?.summary ?? null);
      setKeyPoints(data?.keyPoints ?? []);
    } catch {
      setSumError('网络请求失败');
    } finally {
      setSumLoading(false);
    }
  }

  async function ask(qOverride?: string) {
    const q = (qOverride ?? question).trim();
    if (!q || askLoading) return;
    setAskLoading(true);
    setAskError(null);
    setQuestion('');
    const nextTurns: ChatTurn[] = [...turns, { role: 'user', content: q }];
    setTurns(nextTurns);

    try {
      const res = await fetch(`/api/v1/items/${itemId}/ai`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'ask', question: q, history: turns }),
      });
      const data = (await res.json().catch(() => null)) as
        | { answer?: string; error?: { message?: string } }
        | null;
      if (!res.ok) {
        setAskError(data?.error?.message ?? `问答失败（HTTP ${res.status}）`);
        return;
      }
      setTurns([...nextTurns, { role: 'assistant', content: data?.answer ?? '' }]);
    } catch {
      setAskError('网络请求失败');
    } finally {
      setAskLoading(false);
    }
  }

  async function toNote() {
    if (noteBusy) return;
    setNoteBusy(true);
    try {
      const res = await fetch(`/api/v1/items/${itemId}/to-note`, { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { url: string };
        router.push(data.url);
      }
    } finally {
      setNoteBusy(false);
    }
  }

  return (
    <section className="item-ai-card" aria-label="AI 速览与知识工具">
      <div className="item-ai-head">
        <div className="item-ai-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={open && tab === 'summary'}
            className={`item-ai-tab${open && tab === 'summary' ? ' is-on' : ''}`}
            onClick={() => {
              if (open && tab === 'summary') {
                setOpen(false);
              } else {
                setOpen(true);
                setTab('summary');
              }
            }}
          >
            AI 摘要
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={open && tab === 'ask'}
            className={`item-ai-tab${open && tab === 'ask' ? ' is-on' : ''}`}
            onClick={() => {
              setOpen(true);
              setTab('ask');
            }}
          >
            问文章
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={open && tab === 'similar'}
            className={`item-ai-tab${open && tab === 'similar' ? ' is-on' : ''}`}
            onClick={() => {
              setOpen(true);
              setTab('similar');
            }}
          >
            相似推荐
          </button>
        </div>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void toNote()}
          disabled={noteBusy}
          title="将本篇摘要、高亮与来源链接一键沉淀到笔记本"
        >
          {noteBusy ? '转存中…' : '转存笔记'}
        </button>
      </div>

      {open ? (
        <div className="item-ai-body">
          {tab === 'summary' ? (
            <>
              {summary || keyPoints.length > 0 ? (
                <>
                  {summary ? <p className="item-ai-summary">{summary}</p> : null}
                  {keyPoints.length > 0 ? (
                    <ul className="item-ai-points">
                      {keyPoints.map((kp, i) => (
                        <li key={i}>{kp}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="item-ai-foot">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void runSummarize(true)}
                      disabled={sumLoading}
                    >
                      {sumLoading ? '重新提炼中…' : '重新生成'}
                    </button>
                  </div>
                </>
              ) : (
                <div className="item-ai-empty">
                  <span className="subtle">按需提炼 2 句摘要与 3~5 条核心要点，自动保存供后续检索。</span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void runSummarize(false)}
                    disabled={sumLoading}
                  >
                    {sumLoading ? 'AI 提炼中…' : '生成 AI 摘要'}
                  </button>
                </div>
              )}
              {sumError ? <p className="form-error" style={{ marginTop: 8 }}>{sumError}</p> : null}
            </>
          ) : null}

          {tab === 'ask' ? (
            <div className="item-ai-chat">
              {turns.length === 0 ? (
                <div className="item-ai-chips">
                  {QUICK_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="source-chip"
                      onClick={() => void ask(q)}
                      disabled={askLoading}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="item-ai-turns">
                  {turns.map((t, i) => (
                    <div key={i} className={`item-ai-turn is-${t.role}`}>
                      <span className="item-ai-role">{t.role === 'user' ? '你' : 'AI'}</span>
                      <div className="item-ai-msg">{t.content}</div>
                    </div>
                  ))}
                </div>
              )}

              <form
                className="item-ai-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask();
                }}
              >
                <input
                  type="text"
                  className="input"
                  placeholder="针对这篇文章提问…"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  disabled={askLoading}
                />
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={askLoading || !question.trim()}
                >
                  {askLoading ? '思考中…' : '提问'}
                </button>
              </form>
              {askError ? <p className="form-error" style={{ marginTop: 6 }}>{askError}</p> : null}
            </div>
          ) : null}

          {tab === 'similar' ? (
            simLoading ? (
              <p className="subtle">正在计算语义相似度…</p>
            ) : similar && similar.length > 0 ? (
              <ul className="item-similar-list">
                {similar.map((s) => (
                  <li key={s.id}>
                    <Link href={`/item/${s.id}`} className="item-similar-link">
                      <span className="item-similar-title">{s.title || '无标题'}</span>
                      <span className="subtle">
                        {s.siteName ? `${s.siteName} · ` : ''}
                        相关度 {Math.round(s.similarity * 100)}%
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="subtle">暂时没有找到相似文章，多收藏几篇后会基于向量自动推荐。</p>
            )
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
