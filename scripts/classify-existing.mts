/**
 * 存量条目回填 L1 标签
 *
 *   docker compose exec -T pb-worker \
 *     node /app/node_modules/tsx/dist/cli.mjs /app/scripts/classify-existing.mts
 *
 * 为什么需要它：规则是后加的，之前存进来的条目没有标签。
 * 幂等：已经带标签（手动/规则/LLM）的条目会跳过，不会反复加。
 */
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { getDb, item, itemTag } from '@pb/db';
import { classifyAndTag } from '../apps/worker/src/classifyItem.ts';

const LIMIT = Number(process.env.BACKFILL_LIMIT ?? 1000);

async function main(): Promise<void> {
  const db = getDb();

  // 只取"还没有任何标签"的条目：已打过标签的不动（避免覆盖人工整理）
  const rows = await db
    .select({
      id: item.id,
      source: item.source,
      url: item.url,
      siteName: item.siteName,
      title: item.title,
      contentText: item.contentText,
      author: item.author,
    })
    .from(item)
    .where(
      and(
        eq(item.fetchState, 'done'),
        isNotNull(item.contentText),
        sql`not exists (select 1 from item_tag it where it.item_id = ${item.id})`,
      ),
    )
    .limit(LIMIT);

  console.log(`[backfill] 待处理 ${rows.length} 条（上限 ${LIMIT}）`);

  let tagged = 0;
  let skipped = 0;

  for (const row of rows) {
    const applied = await classifyAndTag(row.id, {
      source: row.source,
      url: row.url,
      siteName: row.siteName,
      title: row.title,
      contentText: row.contentText ?? '',
      author: row.author,
    });

    if (applied.tags.length > 0) {
      tagged += 1;
      console.log(`  ✓ ${row.title?.slice(0, 40) ?? row.id} → ${applied.tags.join(' / ')}`);
    } else {
      skipped += 1;
    }
  }

  console.log(`[backfill] 完成：打标签 ${tagged} 条，未命中 ${skipped} 条`);
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('[backfill] 失败:', err);
  process.exit(1);
});
