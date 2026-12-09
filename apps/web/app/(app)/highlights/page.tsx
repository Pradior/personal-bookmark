import HighlightsCenter from '@/components/HighlightsCenter';
import { listAllHighlights } from '@/lib/highlights';

export const dynamic = 'force-dynamic';

type Props = {
  searchParams: Promise<{ color?: string; q?: string }>;
};

export default async function HighlightsPage({ searchParams }: Props) {
  const params = await searchParams;
  const color = params.color && ['yellow', 'green', 'blue', 'pink'].includes(params.color)
    ? params.color
    : 'all';
  const q = params.q?.trim() ?? '';
  const rows = await listAllHighlights({
    color: color === 'all' ? undefined : color,
    q: q || undefined,
    limit: 200,
  }).catch(() => []);

  return (
    <main className="tables-home" aria-label="标注中心">
      <header className="tables-home-head">
        <div>
          <h1>标注中心</h1>
        </div>
        <span className="notes-count">{rows.length} 条高亮</span>
      </header>
      <div className="tables-list" style={{ maxWidth: 880 }}>
        <HighlightsCenter initial={rows} initialColor={color} initialQuery={q} />
      </div>
    </main>
  );
}
