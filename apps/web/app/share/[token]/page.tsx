import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, desc, eq, ne } from 'drizzle-orm';
import { getDb, highlight, item } from '@pb/db';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ token: string }> };

async function getSharedItem(token: string) {
  if (!token || token.length > 64) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(item)
    .where(and(eq(item.shareToken, token), ne(item.status, 'trashed')))
    .limit(1);
  if (!row) return null;

  const hls = await db
    .select()
    .from(highlight)
    .where(eq(highlight.itemId, row.id))
    .orderBy(desc(highlight.createdAt));

  return { item: row, highlights: hls };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const data = await getSharedItem(token).catch(() => null);
  return {
    title: data?.item.title ? `${data.item.title} · ${env.appName}` : '分享的摘取',
    robots: { index: false, follow: false, nocache: true },
  };
}

/**
 * 单条网络摘取的公开只读分享页（不暴露私有 NAS 资源路径、不含任何站内导航）
 */
export default async function SharedItemPage({ params }: Props) {
  const { token } = await params;
  const data = await getSharedItem(token).catch(() => null);
  if (!data) notFound();

  const { item: row, highlights } = data;
  // 去掉指向私有需鉴权 /api/v1/assets/ 的图片标签，避免未登录访客看到裂图或泄露路径
  const publicHtml = (row.contentHtml ?? '').replace(
    /<img\b[^>]*src=["']\/api\/v1\/assets\/[^"']+["'][^>]*>/gi,
    '',
  );

  return (
    <main className="share-page">
      <article className="share-card">
        <header className="share-head">
          <h1>{row.title ?? '无标题摘取'}</h1>
          <p className="subtle">
            {[row.author, row.siteName].filter(Boolean).join(' · ')}
            {row.url ? (
              <>
                {' · '}
                <a href={row.url} target="_blank" rel="noopener noreferrer">
                  访问原文 ↗
                </a>
              </>
            ) : null}
          </p>
        </header>

        {row.aiSummary || (row.aiKeyPoints && row.aiKeyPoints.length > 0) ? (
          <section className="share-ai-box">
            <strong>AI 要点速览</strong>
            {row.aiSummary ? <p>{row.aiSummary}</p> : null}
            {row.aiKeyPoints && row.aiKeyPoints.length > 0 ? (
              <ul>
                {row.aiKeyPoints.map((kp, idx) => (
                  <li key={idx}>{kp}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {highlights.length > 0 ? (
          <section className="share-hl-box">
            <strong>精选高亮（{highlights.length}）</strong>
            <ul>
              {highlights.map((h) => (
                <li key={h.id}>
                  <blockquote>{h.quote}</blockquote>
                  {h.note ? <p className="subtle">批注：{h.note}</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {publicHtml ? (
          <div className="share-body" dangerouslySetInnerHTML={{ __html: publicHtml }} />
        ) : row.contentText ? (
          <div className="share-body">
            {row.contentText.split(/\n{2,}/).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        ) : null}

        <footer className="share-foot subtle">
          由 {env.appName} 公开分享 · 只读页面
        </footer>
      </article>
    </main>
  );
}
