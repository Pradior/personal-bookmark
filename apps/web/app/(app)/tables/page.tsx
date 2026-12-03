import Link from 'next/link';
import { listTables } from '@/lib/tables';
import NewTableButton from '@/components/tables/NewTableButton';

export const dynamic = 'force-dynamic';

/**
 * 多维表格列表
 *
 * 为什么独立成页而不是塞进笔记本的三栏：表格是"横向铺开"的东西，
 * 挤在 300px 的第二栏里没法用。这里用整块主区域。
 */
export default async function TablesPage() {
  const tables = await listTables().catch(() => []);

  return (
    <div className="tables-home">
      <div className="tables-home-head">
        <h1>表格</h1>
        <NewTableButton />
      </div>

      {tables.length === 0 ? (
        <p className="tables-empty">
          还没有表格。
          <br />
          <span className="subtle">
            适合放这类东西：书单、待购清单、课程表、账号清单、项目任务。
          </span>
        </p>
      ) : (
        <ul className="tables-list">
          {tables.map((table) => (
            <li key={table.id}>
              <Link href={`/tables/${table.id}`} className="tables-card">
                <strong>{table.name}</strong>
                <span className="subtle">
                  {table.rowCount} 行 · {table.fields.length} 列
                </span>
                <span className="tables-card-fields">
                  {table.fields.slice(0, 5).map((f) => (
                    <span key={f.id} className="tables-field-tag">
                      {f.name}
                    </span>
                  ))}
                  {table.fields.length > 5 ? <span className="subtle">+{table.fields.length - 5}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
