/**
 * 把旧的「速记」条目（item.type = 'note'）迁移成笔记本笔记
 *
 * 速记功能已移除，但**历史数据不能丢** —— 那些内容是用户写的，
 * 只是换了个容器。脚本把它们逐条写成 note（正文取 content_text），
 * 然后删掉对应的 item 行。
 *
 * 用法（在 worker 容器里跑，因为镜像里有源码与依赖）：
 *   docker compose exec -T pb-web \
 *     node /app/node_modules/tsx/dist/cli.mjs /app/scripts/migrate-notes.mts --dry-run
 *   docker compose exec -T pb-web \
 *     node /app/node_modules/tsx/dist/cli.mjs /app/scripts/migrate-notes.mts --yes
 *
 * 幂等：迁移完就把 item 删了，再跑一次不会有可迁移的内容。
 */
import { eq } from 'drizzle-orm';
import { getDb, item } from '@pb/db';
import { createNote, getOrCreateDefaultNotebook } from '../apps/web/lib/notebooks.ts';

const DRY_RUN = !process.argv.includes('--yes');

async function main(): Promise<void> {
  const db = getDb();

  const rows = await db
    .select({
      id: item.id,
      title: item.title,
      contentText: item.contentText,
      excerpt: item.excerpt,
      savedAt: item.savedAt,
    })
    .from(item)
    .where(eq(item.type, 'note'));

  if (rows.length === 0) {
    console.log('[migrate-notes] 没有需要迁移的速记');
    process.exit(0);
  }

  console.log(`[migrate-notes] 找到 ${rows.length} 条速记${DRY_RUN ? '（预览模式）' : ''}`);

  const notebookId = DRY_RUN ? null : await getOrCreateDefaultNotebook();
  let migrated = 0;

  for (const row of rows) {
    const body = (row.contentText ?? row.excerpt ?? '').trim();
    const label = row.title?.slice(0, 30) ?? row.id.slice(0, 8);

    if (DRY_RUN) {
      console.log(`  · ${label}（${body.length} 字）`);
      continue;
    }

    const created = await createNote({
      notebookId,
      // 首行当标题，剩余部分当正文；这样列表里看起来和原来一致
      title: row.title ?? '',
      contentMd: body,
      tags: ['速记'],
    });

    await db.delete(item).where(eq(item.id, row.id));
    migrated += 1;
    console.log(`  ✓ ${label} → note ${created.id}`);
  }

  if (DRY_RUN) {
    console.log('\n[migrate-notes] 预览结束。确认无误后加 --yes 真正执行。');
  } else {
    console.log(`\n[migrate-notes] 完成：迁移 ${migrated} 条`);
  }
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('[migrate-notes] 失败:', err);
  process.exit(1);
});
