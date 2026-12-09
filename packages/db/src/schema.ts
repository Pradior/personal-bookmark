/**
 * 数据模型 —— 与 SPEC.md §4 对应。
 *
 * 关键约束（改动前请读 SPEC）：
 * - asset_variant 只允许 thumb / display（ADR-013：原图不落盘）
 * - asset.origin_url 是「预览原图」的唯一取数来源，采集时必须写入
 * - item.search_text 存 jieba 预分词结果，供 to_tsvector('simple', ...) 使用（ADR-005）
 */
import { sql } from 'drizzle-orm';
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  varchar,
  integer,
  bigint,
  real,
  timestamp,
  jsonb,
  boolean,
  index,
  uniqueIndex,
  customType,
} from 'drizzle-orm/pg-core';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/** pgvector 原生类型（需要 001_extensions.sql 先建扩展） */
const vector512 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector(512)';
  },
  toDriver(value: number[]) {
    return JSON.stringify(value);
  },
  fromDriver(value: unknown) {
    return JSON.parse(String(value)) as number[];
  },
});

/* ── 枚举 ─────────────────────────────────────────── */

export const itemTypeEnum = pgEnum('item_type', [
  'article',
  'note',
  'image',
  'video',
  'link',
]);

export const itemSourceEnum = pgEnum('item_source', [
  'wechat',
  'xhs',
  'douyin',
  'web',
  'manual',
]);

export const itemStatusEnum = pgEnum('item_status', ['inbox', 'reading', 'archived', 'trashed']);

export const tagSourceEnum = pgEnum('tag_source', ['manual', 'rule', 'propagated', 'llm']);

/**
 * 抓取状态机（SPEC §9.9 的"处理中卡片"靠它驱动）
 *   queued   → 已入库，等 worker 处理
 *   fetching → 正在抓 HTML / 解析
 *   assets   → 正在下载并转码图片
 *   done     → 完成
 *   failed   → 失败（fetch_error 里写原因），条目仍然保留
 */
export const itemFetchStateEnum = pgEnum('item_fetch_state', [
  'queued',
  'fetching',
  'assets',
  'done',
  'failed',
]);


export const assetKindEnum = pgEnum('asset_kind', [
  'image',
  'thumbnail',
  'pdf',
  'video',
  'audio',
  'cover',
  /** 笔记附件：除图片外的任意文件（zip、docx、txt…） */
  'file',
]);

/** 只有两档：原图不落盘（ADR-013） */
export const assetVariantKindEnum = pgEnum('asset_variant_kind', ['thumb', 'display']);

/* ── 集合：树形，单归属（ADR-011） ────────────────── */

export const collection = pgTable(
  'collection',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    parentId: uuid('parent_id').references((): AnyPgColumn => collection.id, {
      onDelete: 'cascade',
    }),
    name: varchar('name', { length: 120 }).notNull(),
    sort: integer('sort').notNull().default(0),
    /** false = 该集合下的内容不送云端 LLM（ADR-010 隐私开关） */
    aiEnabled: boolean('ai_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('collection_parent_idx').on(t.parentId, t.sort)],
);

/* ── 条目主体 ─────────────────────────────────────── */

export const item = pgTable(
  'item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: itemTypeEnum('type').notNull().default('article'),
    source: itemSourceEnum('source').notNull().default('web'),
    status: itemStatusEnum('status').notNull().default('inbox'),
    /** 是否星标收藏（独立于未读/待读/归档状态） */
    starred: boolean('starred').notNull().default(false),

    /**
     * 原始链接，用于「原文 ↗」，不去参数。
     * 可为空：速记（文字/图片）没有来源链接。
     */
    url: text('url'),
    /**
     * 规范化链接，用于精确去重（SPEC §6.4）。
     * 可为空；唯一索引是**部分索引**（WHERE canonical_url IS NOT NULL），
     * 否则多条速记的 NULL 会互相冲突。
     */
    canonicalUrl: text('canonical_url'),

    title: text('title'),
    author: text('author'),
    siteName: text('site_name'),
    excerpt: text('excerpt'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }),
    /**
     * 进回收站的时间。status='trashed' 时才有值。
     * 存时间而不是布尔，是为了将来能"保留 30 天后自动清除"。
     */
    trashedAt: timestamp('trashed_at', { withTimezone: true }),

    /** 清洗后、图片已改写为 /api/v1/assets/:id */
    contentHtml: text('content_html'),
    contentText: text('content_text'),
    wordCount: integer('word_count').notNull().default(0),
    lang: varchar('lang', { length: 16 }).default('zh'),

    /**
     * 阅读进度 0~1（跨设备同步）
     *
     * 为什么存比例而不是像素：正文高度会随字号、屏幕宽度、图片加载而变，
     * 存 scrollTop 换台设备就对不上了。比例是唯一稳定的量。
     * 用 real 而不是 numeric：这是展示用的近似值，不需要精确到小数位。
     */
    readProgress: real('read_progress').notNull().default(0),

    /**
     * 封面资源。刻意不加外键：item → asset（cover）与 asset → item（item_id）
     * 互相引用会成环；asset 的生命周期已由 asset.item_id 的 cascade 管住，
     * 这里按软引用处理，引用完整性由应用层保证。删除资源时记得置空。
     */
    coverAssetId: uuid('cover_asset_id'),
    collectionId: uuid('collection_id').references(() => collection.id, {
      onDelete: 'set null',
    }),

    /** jieba 预分词，空格连接（ADR-005） */
    searchText: text('search_text').notNull().default(''),
    /** 内容指纹，近似去重 */
    simhash: bigint('simhash', { mode: 'bigint' }),
    /** bge-small-zh-v1.5，512 维（ADR-010） */
    embedding: vector512('embedding'),

    /** AI 自动摘要与要点 */
    aiSummary: text('ai_summary'),
    aiKeyPoints: jsonb('ai_key_points').$type<string[]>(),
    aiUpdatedAt: timestamp('ai_updated_at', { withTimezone: true }),
    /** 单条书签公开分享令牌（null = 未分享） */
    shareToken: varchar('share_token', { length: 48 }),
    sharedAt: timestamp('shared_at', { withTimezone: true }),

    adapterId: varchar('adapter_id', { length: 32 }),
    meta: jsonb('meta').$type<Record<string, unknown>>().default({}),

    /** 抓取状态；手动速记直接是 done，抓取类条目从 queued 开始 */
    fetchState: itemFetchStateEnum('fetch_state').notNull().default('done'),
    /** 失败原因，直接展示给用户（例如"触发人机验证"） */
    fetchError: text('fetch_error'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('item_canonical_url_idx')
      .on(t.canonicalUrl)
      .where(sql`"canonical_url" IS NOT NULL`),
    index('item_status_saved_idx').on(t.status, t.savedAt),
    index('item_starred_idx').on(t.starred, t.savedAt),
    index('item_collection_idx').on(t.collectionId, t.savedAt),
    index('item_source_idx').on(t.source),
    index('item_trashed_idx').on(t.trashedAt),
    index('item_simhash_idx').on(t.simhash),
    index('item_url_idx').on(t.url),
    uniqueIndex('item_share_token_idx')
      .on(t.shareToken)
      .where(sql`"share_token" IS NOT NULL`),
  ],
);

/* ── 资源：只存压缩图，原图按需回源（ADR-013） ────── */

export const asset = pgTable(
  'asset',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id').references(() => item.id, { onDelete: 'cascade' }),
    /** 笔记附件；与 itemId 互斥（一个是抓来的，一个是自己传的） */
    noteId: uuid('note_id').references(() => note.id, { onDelete: 'cascade' }),
    kind: assetKindEnum('kind').notNull().default('image'),
    /** 用户上传时的原始文件名（展示与导出用；不参与磁盘路径） */
    fileName: varchar('file_name', { length: 200 }),

    /** 源文件字节的哈希：下载瞬间算出，用于去重与缓存键；文件本身不留 */
    sha256: varchar('sha256', { length: 64 }).notNull(),
    sourceMime: varchar('source_mime', { length: 64 }),
    sourceWidth: integer('source_width'),
    sourceHeight: integer('source_height'),
    sourceBytes: integer('source_bytes'),

    /** 实际落盘的格式（通常 webp；动图例外为 image/gif） */
    mime: varchar('mime', { length: 64 }).notNull(),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes').notNull().default(0),
    /** GIF / APNG 不转码 */
    animated: boolean('animated').notNull().default(false),

    /** 「预览原图」的唯一取数来源 */
    originUrl: text('origin_url'),
    originReferer: text('origin_referer'),
    originUserAgent: text('origin_user_agent'),

    sourceAvailable: boolean('source_available').notNull().default(true),
    /** unknown | ok | failed | gone */
    sourceStatus: varchar('source_status', { length: 16 }).notNull().default('unknown'),
    sourceCheckedAt: timestamp('source_checked_at', { withTimezone: true }),
    sourceFailCount: integer('source_fail_count').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // 去重范围是"同一个条目内"，不是全局。
    // 全局唯一会让同一张图只能属于一个条目，删除一篇会连带带走另一篇的图；
    // 跨条目重复的图很罕见，多存一份的代价远小于这种耦合。
    index('asset_sha256_idx').on(t.sha256),
    index('asset_item_idx').on(t.itemId),
    uniqueIndex('asset_item_sha_idx').on(t.itemId, t.sha256),
  ],
);

export const assetVariant = pgTable(
  'asset_variant',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    variant: assetVariantKindEnum('variant').notNull(),

    /** 形如 ab/abcdef...-display.webp（sha256 前两位分桶） */
    storageKey: text('storage_key').notNull(),
    mime: varchar('mime', { length: 64 }).notNull(),
    bytes: integer('bytes').notNull().default(0),
    width: integer('width'),
    height: integer('height'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('asset_variant_pk').on(t.assetId, t.variant),
    index('asset_variant_kind_idx').on(t.variant),
  ],
);

/* ── 标签 ─────────────────────────────────────────── */

export const tag = pgTable(
  'tag',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 64 }).notNull(),
    color: varchar('color', { length: 16 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tag_name_idx').on(t.name)],
);

export const itemTag = pgTable(
  'item_tag',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => item.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tag.id, { onDelete: 'cascade' }),
    source: tagSourceEnum('source').notNull().default('manual'),
    confidence: real('confidence').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('item_tag_pk').on(t.itemId, t.tagId),
    index('item_tag_tag_idx').on(t.tagId),
  ],
);

/* ── 高亮（四元组定位，SPEC §8.3） ────────────────── */

export const highlight = pgTable(
  'highlight',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => item.id, { onDelete: 'cascade' }),
    quote: text('quote').notNull(),
    prefix: text('prefix').notNull().default(''),
    suffix: text('suffix').notNull().default(''),
    offset: integer('offset').notNull().default(0),
    color: varchar('color', { length: 16 }).notNull().default('yellow'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('highlight_item_idx').on(t.itemId)],
);

/* ── 原始快照（解析器升级后可重跑） ───────────────── */

export const snapshot = pgTable(
  'snapshot',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => item.id, { onDelete: 'cascade' }),
    /** base64(gzip(html))，大文本走 TOAST */
    rawGz: text('raw_gz').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    bytes: integer('bytes').notNull().default(0),
  },
  (t) => [index('snapshot_item_idx').on(t.itemId)],
);

/* ── 智能集合 / 规则 / 令牌 ────────────────────────── */

export const smartView = pgTable('smart_view', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 120 }).notNull(),
  filter: jsonb('filter').notNull().$type<Record<string, unknown>>(),
  sort: integer('sort').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const rule = pgTable('rule', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 120 }).notNull(),
  enabled: boolean('enabled').notNull().default(true),
  match: jsonb('match').notNull().$type<Record<string, unknown>>(),
  action: jsonb('action').notNull().$type<Record<string, unknown>>(),
  priority: integer('priority').notNull().default(100),
  hitCount: integer('hit_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const accessToken = pgTable(
  'access_token',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 80 }).notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    /** 明文前缀，便于用户辨认是哪一把 */
    prefix: varchar('prefix', { length: 12 }).notNull(),
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{capture,read}'::text[]`),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('access_token_hash_idx').on(t.tokenHash)],
);

/* ── 站点凭据：抓取时附带的 Cookie ──────────────────── *
 *
 * 存的是 Cookie 字符串（不是账号密码）。用途：某些站点未登录时
 * 只返回空壳页面（小红书尤甚），带上登录态才能拿到内容。
 *
 * 安全性：用 AUTH_SECRET 派生密钥做 AES-256-GCM 加密后入库，
 * 数据库被 dump 也不至于直接泄漏。但仍是敏感数据 —— 界面里只显示掩码。
 */
export const siteCredential = pgTable(
  'site_credential',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 域名，形如 xiaohongshu.com；抓取时按 host 后缀匹配 */
    domain: varchar('domain', { length: 200 }).notNull(),
    /** AES-256-GCM 密文，格式 iv.tag.cipher（base64url） */
    cookieCipher: text('cookie_cipher').notNull(),
    /** 部分站点要求 Cookie 与 UA 配套，否则会话失效 */
    userAgent: text('user_agent'),
    referer: text('referer'),
    enabled: boolean('enabled').notNull().default(true),
    note: varchar('note', { length: 200 }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('site_credential_domain_idx').on(t.domain)],
);

/* ── 笔记本（Notebook） ─────────────────────────────── *
 *
 * 参考 EdgeEver 的三栏笔记工作区：笔记本树 · 笔记列表 · 编辑器。
 *
 * 为什么**不复用 item 表**：
 *   item 是"外部抓来的内容"，有抓取状态、封面、原始快照、图片管线；
 *   笔记是"自己写的内容"，没有抓取概念。塞进同一张表会让
 *   `fetchState` 之类的字段对一半行永远无意义，查询也要处处加 type 判断。
 *   分表反而简单。
 */
export const notebook = pgTable(
  'notebook',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 无限层级目录树；null = 顶层 */
    parentId: uuid('parent_id').references((): AnyPgColumn => notebook.id, {
      onDelete: 'cascade',
    }),
    name: varchar('name', { length: 120 }).notNull(),
    sort: integer('sort').notNull().default(0),
    /** 笔记本图标（emoji）。EdgeEver 叫"封面"，这里只做图标，不做杂志封面图 */
    emoji: varchar('emoji', { length: 8 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notebook_parent_idx').on(t.parentId, t.sort)],
);

/* ── 笔记 ───────────────────────────────────────────── *
 *
 * 正文存 Markdown 源（content_md）—— 这是 EdgeEver "开放数据架构"的核心：
 * 数据库随便导，任何 Markdown 工具都能读。
 * content_html 只作缓存（列表摘要、搜索），可从 md 重新渲染。
 */
export const note = pgTable(
  'note',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    notebookId: uuid('notebook_id').references(() => notebook.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    /** Markdown 源，唯一真相 */
    contentMd: text('content_md').notNull().default(''),
    /** 渲染后的 HTML 缓存 */
    contentHtml: text('content_html'),
    /** 列表里显示的一行摘要 */
    excerpt: text('excerpt'),
    /** 标签。用数组而不是关联表：笔记的标签是"随手打"，不需要计数与去重表 */
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    pinned: boolean('pinned').notNull().default(false),
    archived: boolean('archived').notNull().default(false),
    /**
     * 进回收站的时间。null = 正常；有值 = 在回收站里。
     * 和 item 一样存时间而不是布尔：将来做「保留 N 天自动清理」时直接能用。
     */
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    wordCount: integer('word_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('note_notebook_idx').on(t.notebookId, t.updatedAt),
    index('note_pinned_idx').on(t.pinned, t.updatedAt),
  ],
);

/* ── 笔记版本历史 ───────────────────────────────────── *
 *
 * 每次正文变化留一版快照。存的是**保存前的那一版**，
 * 所以历史列表回答的是"我都写过什么"，而不是"我将要写什么"。
 *
 * 为什么要节流：正文是逐字输入的，不节流的话每按一次删除键就是一条，
 * 几百条垃圾既占空间也让界面没法看。节流规则见 lib/noteRevisions.ts。
 */
export const noteRevision = pgTable(
  'note_revision',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => note.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    contentMd: text('content_md').notNull().default(''),
    wordCount: integer('word_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('note_revision_note_idx').on(t.noteId, t.createdAt)],
);

/* ── 笔记的公开分享（短链） ─────────────────────────── *
 *
 * 一条笔记最多一个分享链接。token 是随机串，删掉就等于取消公开。
 * 只读页面在 /s/<token>，不经过登录（middleware 放行），
 * 但**必须 noindex**：否则搜索引擎会把私人笔记爬走。
 */
export const noteShare = pgTable(
  'note_share',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => note.id, { onDelete: 'cascade' }),
    /** 短链 token（22 字符 base62，够随机） */
    token: varchar('token', { length: 32 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('note_share_note_idx').on(t.noteId), uniqueIndex('note_share_token_idx').on(t.token)],
);

/* ── 多维表格 ───────────────────────────────────────── *
 *
 * 结构：一张表有若干"字段定义"（存在 note_table.fields 的 JSONB 里），
 * 每一行只存"字段 id → 值"的 map（note_table_row.data）。
 *
 * 为什么字段定义放 JSONB 而不是独立表：
 *   字段变更频繁（改名、改类型、删掉）但**不需要跨表 join 查询**——
 *   我们不做"按字段分组统计"这类分析，所以 JSONB 足够，还能一次读全表。
 *   代价是字段定义的完整性只能靠应用层校验（见 lib/tableRules.ts）。
 */
export const noteTable = pgTable(
  'note_table',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 120 }).notNull(),
    /** 字段定义：[{ id, name, type, options? }] */
    fields: jsonb('fields').notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('note_table_updated_idx').on(t.updatedAt)],
);

export const noteTableRow = pgTable(
  'note_table_row',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tableId: uuid('table_id')
      .notNull()
      .references(() => noteTable.id, { onDelete: 'cascade' }),
    /** 字段 id → 值；类型由字段定义决定 */
    data: jsonb('data').notNull().default(sql`'{}'::jsonb`),
    sort: integer('sort').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('note_table_row_table_idx').on(t.tableId, t.sort)],
);

/* ── 画布（白板 / 流程图 / 架构图 / 信息图 / 海报） ─── *
 *
 * 五种"画布类"共用一张表，靠 kind 区分：它们的数据都是 Excalidraw 场景，
 * 差别只在初始模板与默认画布尺寸。分成五张表只会让代码重复四遍。
 *
 * 存 Excalidraw 的 { elements, appState } 原始 JSON —— 不自造格式，
 * 这样导出/迁移都能直接用 Excalidraw 自己的工具。
 */
export const canvasKindEnum = pgEnum('canvas_kind', [
  'whiteboard',
  'flow',
  'arch',
  'chart',
  'poster',
]);

export const canvas = pgTable(
  'canvas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 120 }).notNull(),
    kind: canvasKindEnum('kind').notNull().default('whiteboard'),
    /** { elements: [...], appState: {...} } */
    data: jsonb('data').notNull().default(sql`'{"elements":[],"appState":{}}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('canvas_updated_idx').on(t.updatedAt)],
);

/* ── RSS / Atom 订阅源 ────────────────────────────────── */
export const rssFeed = pgTable(
  'rss_feed',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    url: text('url').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    siteUrl: text('site_url'),
    collectionId: uuid('collection_id').references(() => collection.id, {
      onDelete: 'set null',
    }),
    enabled: boolean('enabled').notNull().default(true),
    lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }),
    lastError: text('last_error'),
    itemCount: integer('item_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rss_feed_url_idx').on(t.url)],
);
