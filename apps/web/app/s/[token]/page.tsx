import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getSharedNote } from '@/lib/noteShare';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ token: string }> };

/**
 * 公开分享页（不经过登录）
 *
 * 三条约束：
 *   1. `robots: noindex` —— 私人笔记不能被搜索引擎收录
 *   2. 只渲染 `mdToHtml` 的产物（先转义再套语法），不注入原始 HTML
 *   3. 不带任何导航/侧栏：这是一张"干净的单页"，别人打开看不到你的其他内容
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const shared = await getSharedNote(token).catch(() => null);
  return {
    title: shared ? `${shared.title} · ${env.appName}` : '分享的笔记',
    robots: { index: false, follow: false, nocache: true },
  };
}

export default async function SharedNotePage({ params }: Props) {
  const { token } = await params;
  const shared = await getSharedNote(token).catch(() => null);
  if (!shared) notFound();

  return (
    <main className="share-page">
      <article className="share-card">
        <header className="share-head">
          <h1>{shared.title}</h1>
          <p className="subtle">
            分享于 {new Date(shared.updatedAt).toLocaleDateString('zh-CN')}
          </p>
        </header>
        {/* 渲染器自己先转义再套语法，输出不含未转义标签 */}
        <div
          className="share-body"
          dangerouslySetInnerHTML={{ __html: shared.contentHtml }}
        />
        <footer className="share-foot subtle">由 {env.appName} 生成 · 只读</footer>
      </article>
    </main>
  );
}
