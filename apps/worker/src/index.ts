/**
 * Worker 入口
 *
 * 队列用 pg-boss（ADR-006），队列表就放在同一个 Postgres 里，不需要 Redis。
 * Sprint 1 只接了 capture；assets / clean / index / embed / classify 由
 * capture 任务内部串起来，独立队列留到需要重跑时再拆。
 */
import { Pool } from 'pg';
import PgBoss from 'pg-boss';
import { getDb } from '@pb/db';
import { runCapture, type CaptureJobData } from './jobs/capture';
import { startTrashCleaner } from './jobs/purgeTrash';
import { notifyChannel } from './wecomNotify';
import { browserStatus, discoverBrowser } from './browser';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('[worker] DATABASE_URL 未设置');
  process.exit(1);
}

const APP_SHORT = process.env.APP_SHORT ?? 'pb';

const env = {
  assetsDir: process.env.ASSETS_DIR ?? './data/assets',
  /** 解密站点凭据用；与 web 的 AUTH_SECRET 必须一致 */
  authSecret: process.env.AUTH_SECRET ?? '',
  maxAssetBytes: Number(process.env.MAX_ASSET_BYTES ?? 20 * 1024 * 1024),
  /** 视频单条上限：默认 500MB（图文那套 20MB 太小） */
  maxVideoBytes: Number(process.env.MAX_VIDEO_BYTES ?? String(500 * 1024 * 1024)),
  /** 视频总量上限：默认 20GB，0 = 不限 */
  maxVideoTotalBytes: Number(process.env.MAX_VIDEO_TOTAL_BYTES ?? String(20 * 1024 * 1024 * 1024)),
  displayMaxEdge: Number(process.env.DISPLAY_MAX_EDGE ?? 2000),
  displayQuality: Number(process.env.DISPLAY_WEBP_QUALITY ?? 85),
  concurrency: Number(process.env.WORKER_CONCURRENCY ?? 3),
  /** 回收站保留天数；0 = 永不清理 */
  trashRetentionDays: Number(process.env.TRASH_RETENTION_DAYS ?? 30),
};

const QUEUES = ['capture'] as const;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitForDb(pool: Pool, attempts = 30): Promise<void> {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      await pool.query('select 1');
      if (i > 1) console.log(`[${APP_SHORT}/worker] 数据库已就绪（第 ${i} 次尝试）`);
      return;
    } catch (err) {
      const wait = Math.min(1000 * i, 5000);
      if (i === 1) {
        console.log(`[${APP_SHORT}/worker] 等待数据库…（${(err as Error).message}）`);
      }
      if (i === attempts) throw err;
      await sleep(wait);
    }
  }
}

async function main(): Promise<void> {
  const pool = new Pool({ connectionString, max: 2 });
  await waitForDb(pool);

  const boss = new PgBoss({
    connectionString,
    schema: 'pgboss',
    max: env.concurrency,
    monitorStateIntervalSeconds: 30,
  });

  boss.on('error', (err: unknown) => {
    console.error(`[${APP_SHORT}/worker] pg-boss 错误`, err);
  });

  await boss.start();
  for (const queue of QUEUES) await boss.createQueue(queue);
  console.log(`[${APP_SHORT}/worker] pg-boss 已启动，队列: ${QUEUES.join(', ')}`);

  const db = getDb();

  await boss.work('capture', async (jobs: unknown) => {
    const list = Array.isArray(jobs) ? jobs : [jobs];
    for (const job of list) {
      const data = (job as { data?: CaptureJobData } | null)?.data;
      if (!data?.itemId) {
        console.warn(`[${APP_SHORT}/worker] capture 任务缺少 itemId，跳过`);
        continue;
      }
      await runCapture(data, {
        db,
        assetsDir: env.assetsDir,
        authSecret: env.authSecret,
        maxAssetBytes: env.maxAssetBytes,
        maxVideoBytes: env.maxVideoBytes,
        maxVideoTotalBytes: env.maxVideoTotalBytes,
        displayMaxEdge: env.displayMaxEdge,
        displayQuality: env.displayQuality,
      });
    }
  });

  // 探一次浏览器服务：配了就用配的，没配就试着自动发现
  await discoverBrowser();
  {
    const b = browserStatus();
    if (b.enabled) {
      console.log(`[${APP_SHORT}/worker] 无头浏览器：已启用（${b.source === 'env' ? '配置' : '自动发现'} ${b.url}）`);
    } else {
      console.log(
        `[${APP_SHORT}/worker] 无头浏览器：未启用 —— 小红书/抖音只能拿到空壳。` +
          `启用方式：docker compose --profile browser up -d`,
      );
    }
  }

  console.log(
    `[${APP_SHORT}/worker] 就绪。并发=${env.concurrency}，图片目录=${env.assetsDir}`,
  );

  // 主动通知走哪个通道：启动时打一行，省得抓完了还得猜为什么没消息
  const channel = notifyChannel();
  if (channel === 'webhook') {
    console.log(`[${APP_SHORT}/worker] 企业微信通知：群机器人 webhook`);
  } else if (channel === 'app') {
    console.log(
      `[${APP_SHORT}/worker] 企业微信通知：应用消息（需要固定公网 IP 配「企业可信IP」）`,
    );
  }

  // 回收站自动清理（默认保留 30 天；TRASH_RETENTION_DAYS=0 关闭）
  const stopCleaner = startTrashCleaner(db, {
    assetsDir: env.assetsDir,
    retentionDays: env.trashRetentionDays,
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`[${APP_SHORT}/worker] 收到 ${signal}，正在退出…`);
    stopCleaner();
    try {
      await boss.stop({ graceful: true, timeout: 10_000 });
    } catch {
      /* 退出路径上不抛 */
    }
    await pool.end().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error(`[${APP_SHORT}/worker] 启动失败`, err);
  process.exit(1);
});
