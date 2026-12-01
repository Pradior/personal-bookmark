#!/usr/bin/env bash
# 个人bookmark 从备份恢复
#
# 危险操作：会覆盖当前数据库与 data 目录。脚本会先要你确认（输入 yes）。
#
# 用法：
#   sudo ./scripts/restore.sh backups/pb-20261201-030000
#   （不用带扩展名，脚本会自己找 .sql.gz 和 .tar.gz）
#
# 做了什么：
#   1. 停 pb-web / pb-worker（否则迁移与写入会跟恢复打架）
#   2. 清空并重建数据库（DROP + CREATE），再灌 dump
#   3. 解包 assets / config 覆盖到 ./data
#   4. 重新启动
#
# 注意：drop 数据库会连 pg-boss 的队列表一起清掉，这是预期的 ——
# 备份时就包含它们，恢复后未完成的任务会保留。

set -euo pipefail

cd "$(dirname "$0")/.."

BASE="${1:-}"
COMPOSE="${COMPOSE:-docker compose}"
DB_SERVICE="${DB_SERVICE:-pb-db}"
DB_USER="${DB_USER:-bookmark}"
DB_NAME="${DB_NAME:-bookmark}"

say() { printf '\033[36m[restore]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[restore] 失败：%s\033[0m\n' "$*" >&2; exit 1; }

[ -n "$BASE" ] || fail "用法：./scripts/restore.sh backups/pb-YYYYmmdd-HHMMSS"

SQL="${BASE}.sql.gz"
TAR="${BASE}.tar.gz"
[ -f "$SQL" ] || fail "找不到 $SQL"
[ -f "$TAR" ] || fail "找不到 $TAR（如果当时 data 为空，可先手动解包或跳过）"

if [ -f "${BASE}.sha256" ]; then
  say "校验和…"
  ( cd "$(dirname "$BASE")" && sha256sum -c "$(basename "${BASE}").sha256" --ignore-missing ) || fail "校验失败，备份可能已损坏"
fi

say "即将覆盖：数据库 $DB_NAME、./data/assets、./data/config"
printf '确认继续请输入 yes：'
read -r answer
[ "$answer" = "yes" ] || fail "已取消"

say "停止 web / worker…"
$COMPOSE stop pb-web pb-worker >/dev/null 2>&1 || true

say "重建数据库…"
$COMPOSE exec -T "$DB_SERVICE" psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS ${DB_NAME};" \
  -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};" >/dev/null 2>&1 \
  || fail "重建数据库失败（确认 $DB_SERVICE 在运行）"

say "灌入 dump…"
# pgvector 扩展在 dump 里会重建；如果 dump 里没有，启动时 AUTO_MIGRATE 也会补
gunzip -c "$SQL" | $COMPOSE exec -T "$DB_SERVICE" psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 >/dev/null \
  || fail "导入 SQL 失败"

say "解包 assets / config…"
mkdir -p ./data
tar -xzf "$TAR" -C ./data || fail "解包失败"

say "启动…"
$COMPOSE up -d >/dev/null

say "完成 ✅ 打开界面确认条目数与图片是否正常。"
say "如果登录密码不对：data/config/auth.json 是备份里的那一份，用当时的密码。"
