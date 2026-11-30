/**
 * 回收站自动清理
 *
 * 回收站是软删除（status='trashed' + trashed_at），
 * 但它不会自己变小 —— 不清理的话条目和图片会一直躺着占空间。
 *
 * 设计取舍：
 *   - 保留天数走环境变量 TRASH_RETENTION_DAYS，默认 30；设为 0 表示永不清理
 *   - 用进程内定时器而不是 pg-boss 定时任务：单实例个人部署，没必要为它
 *     引入 scheduler；而且清理失败了下次还会再试，不需要重试语义
 *   - 清理是**幂等**的：删的是"已经过期的 trashed 条目"，重复执行无害
 */
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { asset, assetVariant, getDb, item, type Database } from '@pb/db';

export type PurgeEnv = {
  assetsDir: string;
  /** 保留天数；<= 0 表示不清理 */
  retentionDays: number;
};

/**
 * 纯函数：判断某条回收站条目是否已过保留期。
 * 单独抽出来是为了能单测 —— 时间边界算错会**误删用户数据**。
 */
export function isTrashExpired(
  trashedAt: Date | null,
  retentionDays: number,
  now: Date = new Date(),
): boolean {
  if (retentionDays <= 0) return false;
  if (!trashedAt) return false;
  const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  return trashedAt.getTime() < cutoff;
}

/** 删除磁盘文件；路径必须留在 assetsDir 内（防路径穿越） */
async function deleteFiles(assetsDir: string, keys: string[]): Promise<number> {
  const root = resolve(assetsDir);
  let deleted = 0;

  for (const key of keys) {
    const full = resolve(join(root, key));
    if (full !== root && !full.startsWith(root + sep)) {
      console.warn(`[purge] 跳过越界路径: ${key}`);
      continue;
    }
    try {
      await unlink(full);
      deleted += 1;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        console.warn(`[purge] 删除文件失败 ${key}: ${(err as Error).message}`);
      }
    }
  }

  return deleted;
}

export type PurgeResult = { items: number; files: number };

export async function purgeExpiredTrash(
  db: Database,
  env: PurgeEnv,
  now: Date = new Date(),
): Promise<PurgeResult> {
  if (env.retentionDays <= 0) return { items: 0, files: 0 };

  const cutoff = new Date(now.getTime() - env.retentionDays * 24 * 60 * 60 * 1000);

  const expired = await db
    .select({ id: item.id })
    .from(item)
    .where(
      and(
        eq(item.status, 'trashed'),
        lt(item.trashedAt, cutoff),
        sql`${item.trashedAt} is not null`,
      ),
    )
    .limit(500);

  if (expired.length === 0) return { items: 0, files: 0 };

  const ids = expired.map((r) => r.id);

  // 先取文件路径，删行之后就查不到了
  const assets = await db
    .select({ id: asset.id })
    .from(asset)
    .where(inArray(asset.itemId, ids));

  const variants = assets.length
    ? await db
        .select({ storageKey: assetVariant.storageKey })
        .from(assetVariant)
        .where(
          inArray(
            assetVariant.assetId,
            assets.map((a) => a.id),
          ),
        )
    : [];

  // 行由外键 cascade 带走（asset / variant / tag 关联 / snapshot / highlight）
  const removed = await db.delete(item).where(inArray(item.id, ids)).returning({ id: item.id });

  const files = await deleteFiles(
    env.assetsDir,
    variants.map((v) => v.storageKey),
  );

  return { items: removed.length, files };
}

/** 每 6 小时跑一次；返回 stop 函数便于优雅退出 */
export function startTrashCleaner(
  db: Database,
  env: PurgeEnv,
  options: { intervalMs?: number; runOnStart?: boolean } = {},
): () => void {
  const intervalMs = options.intervalMs ?? 6 * 60 * 60 * 1000;

  if (env.retentionDays <= 0) {
    console.log('[purge] TRASH_RETENTION_DAYS=0，回收站不自动清理');
    return () => undefined;
  }

  const run = async (): Promise<void> => {
    try {
      const result = await purgeExpiredTrash(db, env);
      if (result.items > 0) {
        console.log(
          `[purge] 清理回收站：${result.items} 条（保留 ${env.retentionDays} 天），删除 ${result.files} 个文件`,
        );
      }
    } catch (err) {
      // 清理失败不该让 worker 崩：下次还会再试
      console.warn(`[purge] 清理失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (options.runOnStart !== false) {
    // 延迟一会儿再跑，避开启动时迁移/连接还没就绪的窗口
    setTimeout(() => void run(), 30_000);
  }

  const timer = setInterval(() => void run(), intervalMs);
  return () => clearInterval(timer);
}
