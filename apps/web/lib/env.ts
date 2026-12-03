/** 环境变量集中读取；不在 import 期抛错，避免 next build 阶段就炸 */

function str(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.length > 0 ? v : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return v === '1' || v.toLowerCase() === 'true';
}

export const env = {
  nodeEnv: str('NODE_ENV', 'development'),
  appName: str('APP_NAME', '个人bookmark'),
  appShort: str('APP_SHORT', 'pb'),
  authSecret: str('AUTH_SECRET', ''),
  configDir: str('CONFIG_DIR', './data/config'),
  assetsDir: str('ASSETS_DIR', './data/assets'),
  publicBaseUrl: str('PUBLIC_BASE_URL', 'http://localhost:3000'),
  /** 会话 cookie 名；PAT 走 Authorization: Bearer */
  sessionCookie: 'pb_session',
  sessionDays: 30,
  /**
   * 可选：显式指定管理员密码（来自 .env）。
   * 设置后优先于随机生成，适合"我不想翻日志"的场景。
   * 只在一个凭据文件被创建时生效；已存在则以文件为准。
   */
  adminPassword: str('ADMIN_PASSWORD', ''),
  /** 「预览原图」按需回源（ADR-013） */
  maxSourceBytes: Number(str('MAX_SOURCE_BYTES', '33554432')),
  sourceFetchTimeoutMs: Number(str('SOURCE_FETCH_TIMEOUT_MS', '15000')),
  sourceCacheItems: Number(str('SOURCE_CACHE_ITEMS', '50')),
  displayMaxEdge: Number(str('DISPLAY_MAX_EDGE', '2000')),
  displayWebpQuality: Number(str('DISPLAY_WEBP_QUALITY', '85')),
  showDevHints: bool('SHOW_DEV_HINTS', true),
  /**
   * EdgeEver 知识库地址（可选）
   *
   * EdgeEver 是 AGPL-3.0 的完整笔记产品，不能"嵌"进这个项目，
   * 所以用并排部署：设了这个地址，侧栏就多一个「知识库」入口。
   * 没设就不显示 —— 不装的人不会看到一个点了报错的链接。
   */
  edgeEverUrl: str('EDGE_EVER_URL', ''),
} as const;

/**
 * 版本号手动维护：这个项目按"功能批次"发布，没有语义化版本的严格承诺，
 * 所以不接 package.json（workspace 里那个是 0.0.0 占位）。
 * 1.0 = 三条采集通道 + 阅读 + 检索 + 分类 + 导出备份都已可用。
 */
export const APP_VERSION = '1.0.0';
