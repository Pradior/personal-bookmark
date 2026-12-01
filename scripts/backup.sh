#!/usr/bin/env bash
# 个人bookmark 备份
#
# 为什么需要：数据库目录不能热拷（Postgres 运行中复制会得到损坏的文件），
# 所以必须 pg_dump。图片是普通文件，可以直接打包。
#
# 用法：
#   sudo ./scripts/backup.sh              # 备份到 ./backups
#   sudo BACKUP_DIR=/volume2/bk ./scripts/backup.sh
#   sudo KEEP=14 ./scripts/backup.sh      # 只保留最近 14 份
#
# 产出（放在 $BACKUP_DIR）：
#   pb-YYYYmmdd-HHMMSS.sql.gz   数据库
#   pb-YYYYmmdd-HHMMSS.tar.gz   assets + config（图片与凭据文件）
#   pb-YYYYmmdd-HHMMSS.sha256   校验和
#
# 恢复见 docs/backup.md。

set -euo pipefail

cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${KEEP:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
PREFIX="pb-${STAMP}"

COMPOSE="${COMPOSE:-docker compose}"
DB_SERVICE="${DB_SERVICE:-pb-db}"
DB_USER="${DB_USER:-bookmark}"
DB_NAME="${DB_NAME:-bookmark}"

mkdir -p "$BACKUP_DIR"

say() { printf '\033[36m[backup]\033[0m %s\n' "$*"; }
fail() { printf '\033[31m[backup] 失败：%s\033[0m\n' "$*" >&2; exit 1; }

# ── 前置检查 ─────────────────────────────────────────
command -v docker >/dev/null || fail "找不到 docker"
$COMPOSE ps "$DB_SERVICE" >/dev/null 2>&1 || fail "$DB_SERVICE 没在运行（先 docker compose up -d）"

# ── 1. 数据库 ────────────────────────────────────────
say "导出数据库…"
# -T 关掉 TTY，否则管道里写不进二进制
if ! $COMPOSE exec -T "$DB_SERVICE" pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner \
    | gzip -9 > "$BACKUP_DIR/${PREFIX}.sql.gz"; then
  fail "pg_dump 失败"
fi
DB_SIZE=$(du -h "$BACKUP_DIR/${PREFIX}.sql.gz" | cut -f1)
say "  数据库 ${DB_SIZE}"

# ── 2. 图片与配置 ────────────────────────────────────
say "打包 assets / config…"
# config 里有 auth.json（密码哈希）和凭据文件；都是加密或哈希后的，仍属敏感
if ! tar -czf "$BACKUP_DIR/${PREFIX}.tar.gz" -C ./data assets config 2>/dev/null; then
  say "  data/ 目录不存在或为空，跳过"
fi
[ -f "$BACKUP_DIR/${PREFIX}.tar.gz" ] && say "  文件 $([ -f "$BACKUP_DIR/${PREFIX}.tar.gz" ] && du -h "$BACKUP_DIR/${PREFIX}.tar.gz" | cut -f1)"

# ── 3. 校验和 ────────────────────────────────────────
say "写校验和…"
( cd "$BACKUP_DIR" && sha256sum "${PREFIX}".*.gz "${PREFIX}".*.tar.gz 2>/dev/null > "${PREFIX}.sha256" ) || true

# ── 4. 清理旧备份 ────────────────────────────────────
if [ "$KEEP" -gt 0 ]; then
  say "保留最近 ${KEEP} 份…"
  # 按文件名里的时间戳排序，删掉最旧的
  ls -1t "$BACKUP_DIR"/pb-*.sql.gz 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
    base="${old%.sql.gz}"
    rm -f "$old" "${base}.tar.gz" "${base}.sha256"
    say "  删除 $(basename "$base")"
  done
fi

say "完成 ✅"
say "  ${BACKUP_DIR}/${PREFIX}.sql.gz"
say "  ${BACKUP_DIR}/${PREFIX}.tar.gz"
say ""
say "提示：接到 UGOS 任务计划里每天跑一次。"
say "      Hyper Backup 也可以直接备份整个 ./data 目录（db 子目录必须停止容器后再备）。"
