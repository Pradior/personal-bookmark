# 备份与恢复

这个应用的全部数据只有两处：

| 位置 | 内容 | 怎么备 |
|---|---|---|
| `./data/db`（Postgres） | 条目、标签、集合、高亮、凭据密文、任务队列 | **必须 pg_dump**，不能拷目录 |
| `./data/assets` | 图片（webp） | 直接打包 |
| `./data/config` | `auth.json`（密码哈希）、站点凭据文件 | 直接打包 |

> **为什么数据库不能直接复制**：Postgres 运行中写页面，复制出来的目录是不一致的状态，
> 恢复时会报 "invalid checkpoint" 或静默丢页。必须走 `pg_dump`。

---

## 一、内容导出（轻量，随时可用）

设置 → 数据与备份 → 导出全部。

产出 zip：`items/*.md` + `assets/` + `items.json` + `highlights.md`。

- 适合：把内容搬去 Obsidian、迁移、留一份"人可读"的快照
- **不适合**当灾难恢复：它不含数据库本身，恢复后没有登录凭据、任务队列、索引

命令行也能拿（带令牌）：

```bash
curl -s -H "Authorization: Bearer pb_你的令牌" \
  "https://你的地址/api/v1/export?scope=all" -o backup.zip
```

---

## 二、完整备份（含数据库）

```bash
cd /volume1/docker/personal-bookmark
sudo ./scripts/backup.sh
```

产出到 `./backups/`：

```
pb-20261201-030000.sql.gz    数据库
pb-20261201-030000.tar.gz    assets + config
pb-20261201-030000.sha256    校验和
```

可调参数：

```bash
sudo BACKUP_DIR=/volume2/backup KEEP=14 ./scripts/backup.sh
```

| 变量 | 默认 | 说明 |
|---|---|---|
| `BACKUP_DIR` | `./backups` | 备份放哪 |
| `KEEP` | `7` | 保留几份，0 = 不清理 |
| `COMPOSE` | `docker compose` | 如果你用 podman 之类的 |

### 定时执行

接到 UGOS 的**任务计划**里，命令填：

```bash
/volume1/docker/personal-bookmark/scripts/backup.sh
```

时间建议凌晨 3 点。首月建议每天跑，观察体积增长正常后再放宽到每周。

> 备份文件里含 `auth.json` 和凭据密文，**别随手丢到公共网盘**。
> 凭据用 `AUTH_SECRET` 加密，所以备份 + `.env` 才是完整的一份；
> 只丢备份不丢 `.env` 的话，站点 Cookie 解不开（条目本身不受影响）。

---

## 三、恢复

```bash
cd /volume1/docker/personal-bookmark
sudo ./scripts/restore.sh backups/pb-20261201-030000
```

脚本会：

1. 校验 sha256（有 `.sha256` 时）
2. **要求输入 `yes` 确认** —— 这是覆盖操作
3. 停 `pb-web` / `pb-worker`
4. `DROP DATABASE` + `CREATE DATABASE`，灌入 dump
5. 解包 `assets` / `config` 到 `./data`
6. 重新 `up -d`

恢复后：

- 登录密码是**备份当时**的那份（`config/auth.json` 里的哈希）
- 忘了密码：删掉 `data/config/auth.json`，重启后日志里会打印新的初始密码
- 未完成抓取任务的会保留在队列里，worker 启动后继续

---

## 四、只恢复图片（不动数据库）

图片丢了但数据库还在（比如误删 `assets`）：

```bash
tar -xzf backups/pb-20261201-030000.tar.gz -C ./data assets
```

数据库里的 `asset_variant.storage_key` 指向 `data/assets/<xx>/<hash>-display.webp`，
只要目录结构对得上，界面立刻恢复。

---

## 五、迁移到另一台机器

1. 旧机器：`sudo ./scripts/backup.sh`
2. 把 `backups/pb-*.sql.gz`、`pb-*.tar.gz`、`.env` 三个东西拷到新机器
3. 新机器：按 `docs/deploy-ugreen.md` 起服务（先别打开界面）
4. `sudo ./scripts/restore.sh <备份前缀>`
5. 打开界面验证条目数、图片、登录

> **一定带上 `.env`**：里面的 `AUTH_SECRET` 是解密站点 Cookie 的密钥。
> 不带的话，条目都在、但小红书/知乎这类需要凭据的站会抓不到。

---

## 六、检查备份是否可用

不要等出事才验证。每月花两分钟：

```bash
# 1. 能不能解压
gunzip -t backups/pb-20261201-030000.sql.gz && echo OK

# 2. dump 里有没有表
gunzip -c backups/pb-20261201-030000.sql.gz | grep -c 'CREATE TABLE'

# 3. 文件包里有多少图
tar -tzf backups/pb-20261201-030000.tar.gz | grep -c 'assets/'
```

更彻底的做法：在另一台机器上真的恢复一次。**没恢复过的备份不算备份。**
