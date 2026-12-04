# 个人bookmark

> 把中文互联网的碎片内容，完整、可检索、永久地搬回自己家。

自托管的个人收藏与稍后读工具。针对 **微信公众号 / 小红书 / 抖音** 做了专门适配——这是 Cubox（需付费）和 Karakeep（公众号图片裂）都没解决好的场景。

## 现状

**两种东西装在一起**：外面是「收藏 / 稍后读」，里面是「笔记本」。两者共用同一套登录与搜索入口，数据各自独立。

| 已完成 | 待验证 / 待补 |
|---|---|
| 11+2 张表迁移、登录、三栏界面 | 小红书 / 抖音的服务端抓取（部分内容必须靠扩展） |
| 公众号 / 通用网页 adapter（68 项断言，含图片消息与空壳页识别） | L2 向量分类（需本地 embedding 模型） |
| 小红书 / 抖音 adapter（50 / 31 项断言） | 真机端到端（Windows 上无 Docker/DB，靠你在 NAS 上验） |
| 图片两档变体（display/thumb，原图不落盘） |  |
| PWA 安装引导（窄屏未安装时出现一次） | |
| 阅读页 + 全屏 lightbox + 「预览原图」 | |
| 粘贴框保存 + 异步轮询进度 | |
| **Chrome MV3 扩展**（渲染后 DOM + 按尺寸筛图） | |
| **站点凭据**（Cookie，AES-256-GCM 加密入库） | |
| **阅读体验**（字号/行高、进度条、J/K 翻页） | |
| **收件箱键盘流**（J/K/Enter/O/E/G G/?） | |
| **标签与集合**（手动分类、侧栏筛选） | |
| **回收站**（软删除 + 恢复 + 批量彻底删除） | |
| **多选与批量操作**（归档/待读/移集合/删除） | |
| **全文搜索**（FTS + trigram，中文按子串） | |
| **来源筛选**（公众号/小红书/抖音/网页） | |
| **设置页改密码**（改完所有会话失效） | |
| **无头浏览器容器**（可选；小红书/抖音/知乎/海外社交直接走浏览器） | |
| **L1 自动分类**（8 条确定性规则，采集时自动打标签） | |
| **回收站自动清理**（默认保留 30 天，可关闭） | |
| **正文高亮**（划选保存金句，点一下删除） | |
| **搜索命中高亮 + 游标分页** | |
| **标签自动补全 + 集合拖拽排序** | |
| **L3 LLM 打标**（DeepSeek，默认关闭） | |
| **手机一键保存**（快捷指令 + 轻点背面，2 步存公众号） | |
| **企业微信 bot**（转发一次就存档，可选） | |
| **8 套强调色 + 设置页分区导航** | |
| **移动端适配**（抽屉导航、卡片与阅读页窄屏布局） | |
| **导出**（Markdown + 图片 + JSON，Obsidian 直接可读） | |
| **备份/恢复脚本**（pg_dump + data，带校验和） | |
| **阅读进度跨设备同步**（读到哪了就存哪，卡片显示百分比） | |
| 玻璃拟态界面层（导航与浮层，正文保持哑光） | |
| **界面结构**：侧栏「网络摘取 / 笔记本」两大类（树可折叠）；侧栏顶部快速查找 + 新增；主题开关归到设置上方；新增链接为居中弹窗（可一次多条，快捷键 n）；笔记有回收站；全站字号收敛到 8 级比例尺 | |

### 笔记本（参考 EdgeEver）

| 能力 | 说明 |
|---|---|
| 三栏工作区 | 目录树 / 笔记列表 / 编辑器；侧栏顶部是「+ 新建笔记」与「更多类型」下拉（未实现的类型明确标「待做」） |
| 无限层级笔记本 | `parentId` 自引用；删除笔记本**不删笔记**（上移到父级） |
| Markdown 编辑 | 工具栏 + 预览；`content_md` 是唯一真相 |
| **富文本编辑（可选）** | `RICH_EDITOR=true` 打开 TipTap 所见即所得；**存的仍是 Markdown**，随时可切回 |
| 自动保存 | 输入防抖 800ms；切笔记 / 关页面补发（keepalive） |
| 版本历史 | 节流快照（间隔 <2 分钟且改动 <300 字不存），最多 50 版，恢复前自动保底 |
| 附件 | 粘贴截图 / 拖拽 / 选文件；图片两档变体，其它文件原样存 |
| 章节导航 | 由标题生成目录，点了跳到锚点 |
| 思维导图 | 标题成主干、列表项成分支（只读渲染） |
| 模板库 | 会议纪要 / 读书笔记 / 周报 / 灵感 / 复盘 / 文章草稿 |
| 公开短链 | `/s/<token>` 只读页，随机 token，`noindex`，关闭即失效 |
| **AI 写作（可选）** | `LLM_WRITE=true` 后选中文字 → 润色 / 摘要 / 续写 / 翻译 / 提取待办；先预览再应用，应用时自动存一版历史 |
| **多维表格** | 六种字段（文本/数字/单选/勾选/日期/链接）；点表头排序、按关键词筛选、导出 CSV；列可增删 |
| **画布** | 白板 / 流程图 / 架构图 / 信息图 / 海报（Excalidraw，MIT）；自动保存、导出 PNG |
| 检索 | 标题 + 正文子串（`ILIKE` + trigram 索引）+ 标签筛选 |

差异与后续计划见 **[docs/notebook.md](docs/notebook.md)** 与 **[docs/notebook-roadmap.md](docs/notebook-roadmap.md)**。

自检：**1092 项断言 / 39 个套件**（URL 22 / 公众号 68 / 小红书 50 / 抖音 31 / 凭据 22 / 提示合并 17 /
图片变体 29 / 通用站点 13 / 规则分类 23 / 高亮定位 21 / 高亮 DOM 23 / 搜索切分 23 /
SQL 25 / 密码 16 / 浏览器 14 / 回收站保留 11 / LLM 解析 32 / 快捷输入 17 / 企业微信 60 / 企业微信回调参数 16 / 企业微信通知 36 / 强调色 34 / 移动端 23 / 导出转换 26 / API 鉴权 32 / 阅读进度 34 / Markdown 渲染 46 / 版本历史 21 / 附件规则 37 / 大纲导图 26 / 分享模板 19 / 富文本往返 28 / AI 写作 30 / 多维表格 51 / 画布规则 42 / 视图参数 20 / 视频解析 19 / 页脚样板文 7 / 小红书图片 7），
外加 compose 与浏览器扩展的静态校验。

设计与架构决策全部记录在 **[SPEC.md](./SPEC.md)**，动手前请先读它。

## 快速开始

环境要求：Node 22+、pnpm 10+、Docker（只需要里面的 Postgres）。

```bash
cp .env.example .env          # 填 DB_PASSWORD / AUTH_SECRET
pnpm install

docker compose up -d pb-db    # 只起数据库
pnpm db:migrate               # 建表 + 扩展 + 索引
pnpm dev                      # web(:3000) + worker
```

首启的 `pb-web` 日志会打印随机生成的管理员密码。**打开登录页时就会生成**，所以先访问一次页面再看日志：

```bash
# 本地直接看终端；容器里用
docker compose logs pb-web | tail -30
```

不想翻日志？在 `.env` 里设 `ADMIN_PASSWORD=你的密码` 即可（只在 `data/config/auth.json` 不存在时生效）。

忘记密码：删掉 `data/config/auth.json` 重启即可重新生成。

验证接口：

```bash
curl -s localhost:3000/api/v1/health          # {"ok":true,"db":true,...}
# 在 /settings 建一个 PAT 之后
curl -s localhost:3000/api/v1/items -H "Authorization: Bearer pb_xxx"
```

`pnpm --filter @pb/core check` 跑 URL 规范化自检（19 项）。
`pnpm check:compose` 静态校验 compose 与 Dockerfile（语法、服务、target、环境变量对齐）。

## 为什么再造一个

| 维度 | Cubox | Karakeep | 本项目 |
|---|---|---|---|
| 公众号正文 | ✅ | ❌ 图片裂 | ✅ |
| 公众号图片 | ✅ | ❌ 防盗链 + 懒加载 | ✅ 强制本地化 |
| 费用 | 会员制 | 免费 | 全功能免费 |
| 数据主权 | ❌ 云端 | ✅ | ✅ 全本地 |

Karakeep 的问题很具体：公众号图片用 `data-src` 懒加载且 `mmbiz.qpic.cn` 有 Referer 防盗链（[issue #2493](https://github.com/karakeep-app/karakeep/issues/2493)）。本项目从架构上绕开——**采集在客户端做，图片强制落盘**。

## 三条设计铁律

1. **完整快照** — 正文 + 图片全落本地。原文删了也还在。
2. **客户端优先抓取** — 浏览器里文章已经渲染好，抓这个比服务端硬爬稳得多。
3. **正文图片绝不热链** — 只认本地资源。唯一例外是「预览原图」：用户显式点击时才从源站回源，且失败可降级。

## 计划中的能力

- 公众号文章：正文 + 全部图片（压缩图长期保存；点开全屏可按需「预览原图」）
- 小红书 / 抖音：封面 + 文案 + 链接
- 自动分类（规则 → 向量近邻传播 → LLM 建议）+ 手动整理
- 中文全文检索 + 语义检索
- 键盘流 Inbox、划词高亮、PWA、Markdown 导出
- 界面参考 **Cubox**（结构与气质）+ **Karakeep**（信息密度与暗色）：桌面三栏内联阅读、移动端底部 tab、三档主题

### 还没做的（笔记本）

按 [docs/notebook-roadmap.md](docs/notebook-roadmap.md) 推进，剩下的：

| 项 | 为什么还没做 |
|---|---|
| 杂志封面 | 纯排版，可随时插队 |
| 插件与主题市场 | 需要插件运行时与沙箱，风险最高 |
| 多端原生客户端 | 不做：PWA 已覆盖 |
| CRDT 离线同步 | 不做：单用户单实例，收益远小于复杂度 |

## 部署目标

绿联 DXP4800（Intel N100 / 16GB）上的 Docker，3 个容器：

```
pb-web (Next.js)  +  pb-worker (抓取/转码/索引)  +  pb-db (Postgres + pgvector)
```

1 万条目预算：约 **11 GB** 存储（只存压缩图，原图不落盘）、约 1 GB 运行时内存。

**镜像由 CI 构建并推送到 GHCR**，所以部署机器上不需要源码、也不需要 `docker build`：

```
ghcr.io/pradior/personal-bookmark-web:latest
ghcr.io/pradior/personal-bookmark-worker:latest
```

文档：

| 文档 | 内容 |
|---|---|
| [docs/deploy-ugreen.md](docs/deploy-ugreen.md) | 绿联 NAS 部署、更新、排错 |
| [docs/backup.md](docs/backup.md) | 备份 / 恢复 / 迁移到新机器 |
| [docs/mobile-ios.md](docs/mobile-ios.md) | 手机上怎么最快存进来（快捷指令 + 轻点背面） |
| [docs/wecom-bot.md](docs/wecom-bot.md) | 企业微信「转发即存档」（可选） |
| [docs/notebook.md](docs/notebook.md) | 笔记本（含与 EdgeEver 的差异清单） |
| [docs/notebook-roadmap.md](docs/notebook-roadmap.md) | 笔记本功能路线图（分阶段、含验收标准） |
| [docs/hygiene.md](docs/hygiene.md) | 代码卫生约定：共享工具在哪、哪些重复是刻意的、体检怎么做 |
| [docs/video.md](docs/video.md) | 视频收藏（Range/播放器/手动上传/小红书/抖音，含已知限制） |
| [docs/notebook.md](docs/notebook.md) | 笔记本（含与 EdgeEver 的差异清单） |
| [docs/notebook-roadmap.md](docs/notebook-roadmap.md) | 笔记本功能路线图（分阶段、含验收标准） |
| [docs/hygiene.md](docs/hygiene.md) | 代码卫生约定：共享工具在哪、哪些重复是刻意的、体检怎么做 |
| [docs/video.md](docs/video.md) | 视频收藏（Range/播放器/手动上传/小红书/抖音，含已知限制） |

部署只要两个文件（`docker-compose.yml` + `.env.example`），详见 [docs/deploy-ugreen.md](docs/deploy-ugreen.md)。

想从源码构建（改代码立刻生效 / 不依赖 GHCR）：

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

## 目录

```
apps/web            Next.js 15 — UI 与 /api/v1
apps/worker         队列消费者（pg-boss）：抓取 / 转码 / 分类 / 清理
apps/extension      Chrome MV3 扩展（渲染后 DOM + 按尺寸筛图）
apps/browser        无头浏览器服务（可选容器，渲染 JS 页面）
packages/core       URL 规范化、adapter、清洗、分词、规则分类、高亮定位
packages/db         Drizzle schema + 迁移 + 手写 SQL（扩展、函数索引）
packages/contract   zod schema —— 扩展 / iOS / 第三方共用契约
docker/             Dockerfile（web / worker / browser 三个 target）、entrypoint
docs/               部署 / 备份 / 手机入口 / 企业微信 bot
assets/             icon 源图（scripts/build-icons.py 从这里生成整套图标）
data/               运行时数据（gitignore）：db / assets / config
```

## 开发

环境要求：Node 22+、pnpm 10+、Docker。

```bash
cp .env.example .env      # 填入 DB_PASSWORD / AUTH_SECRET
pnpm install
docker compose up -d pb-db
pnpm db:migrate
pnpm dev                  # web + worker
```

首次启动的初始密码会打印在 `pb-web` 日志里。

改 schema 之后：

```bash
pnpm db:generate          # drizzle-kit 从 src/schema.ts 生成 SQL
pnpm db:migrate           # 应用迁移，再跑 sql/*.sql 里的扩展与函数索引
```

## 与 SPEC 的差异

实现时偏离了 SPEC 的地方，记在这里免得后面翻旧账：

| 项 | SPEC 写的 | 实际实现 | 原因 |
|---|---|---|---|
| 密码哈希 | `@node-rs/argon2` | `node:crypto` 的 scrypt | 避免原生依赖；scrypt(N=16384) 对单用户自托管足够，且 Docker 构建更省事 |
| 样式方案 | Tailwind + shadcn/ui | 原生 CSS + Design Tokens | 先把 §9.6 的令牌落地；少一层构建配置，迁移到 Tailwind 时变量名可直接复用 |
| 图标 | `lucide-react` | 手写 SVG（8 个） | 只用到 8 个图标，不值得为它加依赖 |
| 镜像 | web / worker 两个镜像 | 单 Dockerfile 两个 target | 共享 deps/builder 阶段，构建缓存命中更好，仍是两个镜像 |
| `item.cover_asset_id` | 外键 → `asset.id` | 软引用，无外键 | `item ↔ asset` 会成环；资源生命周期已由 `asset.item_id` 的 cascade 管住 |
| 包管理器链接 | 未指定 | `nodeLinker=hoisted` | Next 在 pnpm 隔离链接下解析不到 `styled-jsx`/`@swc/helpers`，Windows 上尤其明显 |
| 迁移方式 | drizzle-kit 一步到位 | 扩展 → drizzle 迁移 → 函数索引 三步 | `vector(512)` 列依赖扩展先存在；表达式 GIN/HNSW 索引 drizzle-kit 生成不了 |
| Worker 运行时 | Node 类型剥离（`--experimental-strip-types`） | `tsx` | 类型剥离不支持无扩展名的相对导入（`import './url'`），而 workspace 包内部全是这种写法；改用 tsx 零改动 |

## 免责声明

本工具仅用于**个人**对自己已可访问内容的归档备份。请遵守目标网站的服务条款，不要用于批量抓取或内容再分发。仓库内不含任何真实文章内容。
