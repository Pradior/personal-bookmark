import TableGrid from '@/components/tables/TableGrid';
import { getTable } from '@/lib/tables';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

export default async function TablePage({ params }: Props) {
  const { id } = await params;
  const data = await getTable(id).catch(() => null);
  if (!data) notFound();

  return (
    <TableGrid
      tableId={data.table.id}
      name={data.table.name}
      fields={data.table.fields}
      rows={data.rows.map((r) => ({ id: r.id, data: r.data }))}
    />
  );
}
