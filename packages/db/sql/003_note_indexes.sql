-- 笔记（notebook）的检索索引
--
-- 两套并存，和 item 的做法一致：
--   1. tsvector + GIN：中文分词靠 'simple' 配置（按空格切），
--      所以应用层会把查询词用空格连接后再走 to_tsquery
--   2. pg_trgm + GIN：中文没有空格，靠三元组做子串匹配兜底
--
-- 为什么不用一个 'chinese' 配置：Postgres 自带没有中文分词器（需要 zhparser
-- 扩展），为了不引入额外依赖，用"simple + trigram"这套组合，实测够用。

CREATE INDEX IF NOT EXISTS note_fts_idx ON "note"
  USING gin (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(content_md, '')));

CREATE INDEX IF NOT EXISTS note_title_trgm_idx ON "note"
  USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS note_content_trgm_idx ON "note"
  USING gin (content_md gin_trgm_ops);

-- 标签数组：筛选「某个标签下的笔记」
CREATE INDEX IF NOT EXISTS note_tags_idx ON "note" USING gin (tags);

-- 未分类笔记（notebook_id 为 null）也要能按更新时间排序
CREATE INDEX IF NOT EXISTS note_updated_idx ON "note" (updated_at DESC);
