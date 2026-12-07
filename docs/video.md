# 视频（P12a–P12c）

收藏小红书、抖音的视频。目标是「有视频留着就行」——**不强求去水印**，
不转码、不抽帧（先不做 ffmpeg）。

## 已实现

| 部分 | 内容 |
|---|---|
| **Range 支持** | 资源路由支持 `206` + `Content-Range`，视频能拖进度条、边下边播 |
| **播放器** | 阅读页与右栏预览都能播；封面作 `poster`，不自动播放 |
| **手动上传** | 新增弹窗里的「上传本地视频」，流式写盘（不拼 multipart，500MB 也不进内存） |
| **小红书** | 纯 HTTP 解析 `__INITIAL_STATE__` 里的 `originVideoKey` → `sns-video-bd.xhscdn.com/<key>` |
| **抖音** | 浏览器容器新增 `/video`：打开页面，在网络层抓 `.mp4`/`.m3u8` 请求（让页面自己算签名） |
| **降级** | 拿不到视频直链时，条目照样入库（封面 + 链接 + 文案），只是 `type` 保持 `article` |

## 数据怎么存

```
item (type='video', url=原链接, coverAssetId=封面, meta.videoAssetId=视频)
  └── asset (kind='video', mime='video/mp4')
        └── asset_variant (variant='display', storageKey='ab/<id>.mp4')
```

- 视频**只存一档**（原样），不转码、不生成多清晰度
- 封面走图片管线（display + thumb），卡片和播放器都用 thumb
- 数据库不用改：`item.type` 与 `asset.kind` 本来就有 `video`

## 三条路径

```
粘贴链接
   │
   ├─ 小红书 → 服务端 HTML 里就有 originVideoKey（最快，不用起浏览器）
   ├─ 抖音   → adapter 拿不到 → 浏览器 /video 拦截 mp4
   └─ 本地文件 → 新增弹窗里上传（流式写盘）
                     ↓
               ingestVideo：下载 → 写 .part → 校验大小 → 改名 → 写库
```

## 配额与上限

| 项 | 默认 | 环境变量 |
|---|---|---|
| 单条视频上限 | 500 MB | `MAX_VIDEO_BYTES` |
| **视频总量上限** | **20 GB** | `MAX_VIDEO_TOTAL_BYTES`（0 = 不限） |
| 单张图片上限 | 20 MB | `MAX_ASSET_BYTES` |

超限直接放弃并写一条警告，**不会**让整条抓取失败。

### 配额怎么生效

- 下载前先算「已占用」（`sum(asset.bytes) where kind='video'`），达到上限就**不下载**，
  条目仍入库（封面+链接），警告里写明「配额已满，清理回收站后自动释放」
- 手动上传同样拦，返回明确错误
- 释放空间靠回收站：删条目 → 进回收站 → `TRASH_RETENTION_DAYS`（默认 30 天）后
  自动清理，清理时会 `unlink` 磁盘文件（视频也在内）
- 想看当前占用：`GET /api/v1/items/video` 返回 `{ usedBytes, quotaBytes, percent }`

## 封面从哪来

视频笔记的 `imageList` 常常是空数组，所以封面要按顺序找：

```
imageList[0].urlDefault → imageList[0].urlPre
→ video.image.firstFrameUrl → video.image.urlDefault → video.image.url
→ video.cover → note.cover → note.coverUrl
```

万一全都没有，**卡片直接用视频自己的首帧当封面**
（`<video preload="metadata" src="...#t=0.1">`），不需要 ffmpeg。
列表页会一次性批量查出视频 asset id（不是 N+1），只有真的没封面的条目才走这条。

## 抖音抓取链路（2026-12-07 实测重写）

实测确认旧路已全部失效：
- `iesdouyin.com/web/api/v2/aweme/iteminfo/` 返回 HTTP 200 但 **0 字节**
- `iesdouyin.com/share/video/<id>/` 手机 UA 的 `_ROUTER_DATA` 只剩 AB 测试配置，没有作品数据
- `douyin.com/video/<id>` 渲染后的 DOM 里没有 `_ROUTER_DATA` / `#RENDER_DATA`；播放器还走 MSE 分段加载（1.5KB 分片），并夹带 199KB 的 H.265 探测假视频 `uuu_265.mp4`

**现在的主路径（需启用 `pb-browser` 容器，无需登录 Cookie）**：

1. **URL 规整**：带 `?modal_id=<id>` 的流页（精选/发现/用户页）自动转到 `/video/<id>`；`v.douyin.com` 短链与 `iesdouyin.com/share/video/<id>/` 自动跟随跳转到独立视频页
2. **拦截详情 JSON**：`pb-browser` 在导航前监听 `/aweme/v1/web/aweme/detail/`，拿到页面自己算完 `a_bogus` 签名后的完整 `aweme_detail`，注入 `<script id="PB_DOUYIN_DETAIL">` 交给 `douyinAdapter`
3. **直链挑选与容错**：优先选 H.264（`play_addr_h264` → `bit_rate` 中 `is_h265=0` → `play_addr`），把 `/playwm/` 换为 `/play/`，同时带出最多 4 个备用 CDN 节点；`ingestVideo` 依次尝试并校验 `content-type` 与最小体积
4. **图文笔记**：若 `aweme_detail.images` 非空，直接按 `image` 条目保存全部配图
5. **探测兜底**：`/video` 同样拦截 `aweme/detail`，并过滤 `uuu_265.mp4` 假视频、用 `Content-Range` 还原 206 分段的真实文件大小；worker 只取 `kind === 'mp4'`，不会再把图片或 `m3u8` 误当成 mp4 去下载

⚠️ 注意：在 NAS / Linux 容器无登录态访问时，抖音可能会弹出滑块人机验证（日志出现 `captcha=是`、`catpcha.byteimg.com`）。系统会直接中止并提示验证码拦截（不再把验证码图/营业执照误存成图集）。此时请在「设置 → 站点凭据」添加 `douyin.com` 的登录 Cookie（对 `v.douyin.com` 短链与 `iesdouyin.com` 分享链同样自动生效），或在浏览器中打开后用扩展保存。

## 页脚样板文拦截

抖音这类纯前端页面，服务端只回页脚。之前 generic 会把
「京ICP备…／营业执照／网络谣言曝光台」当成正文存下来。

现在按**命中行数占比**判断（不是关键词出现一次就拦）：
命中 ≥35% 或 ≥8 行 → 判为"没抓到正文"，条目存成裸链接。

真实文章里提一次"营业执照"不会误判，这条有单独自检覆盖。

## 小红书为什么需要浏览器

实测（2026-12-04，真实笔记链接）：服务端拿到的 HTML 只有 **37KB 的空壳**，
`__INITIAL_STATE__` 里只有视频播放器配置，**没有 `noteDetailMap`** ——
笔记数据和视频地址都是前端渲染时才拿到的。

所以小红书这条链路是：

1. 服务端 HTML → 判断是空壳
2. 起浏览器渲染 → DOM 里有标题/图片（这条路径早就有了）
3. **视频直链**：优先从渲染后的 `<video src>` / `og:video` 里取；
   取不到就由 worker 调浏览器容器的 `/video`，在网络层拦 `.mp4`/`.m3u8`

必须启用浏览器容器：

```bash
sudo docker compose --profile browser up -d pb-browser
# .env 里配 BROWSER_URL=http://pb-browser:3001
```

没启用时：条目照常保存（标题/文案/封面/链接），警告里会写明
「小红书整站是前端渲染，视频也必须靠浏览器容器才能拿到」。

## 浏览器到底有没有生效（最常见的坑）

**容器起来了 ≠ worker 在用。** 之前 `BROWSER_URL` 默认空串，
`--profile browser up -d` 起了容器，worker 却看不出它存在，还不报错。

现在改成自动发现：worker 启动时探一遍
`pb-browser:3001` → `127.0.0.1:3001` → `localhost:3001`，
通了就自动启用。启动日志会明确写出来：

```
[pb/worker] 无头浏览器：已启用（自动发现 http://pb-browser:3001）
```

或者：

```
[pb/worker] 无头浏览器：未启用 —— 小红书/抖音只能拿到空壳。
            启用方式：docker compose --profile browser up -d
```

不想翻日志的话，`GET /api/v1/health` 现在会返回：

```json
{ "browser": { "enabled": true, "url": "http://pb-browser:3001" } }
```

## 排障：看到"内容不完整"或没有视频

| 症状 | 原因 | 怎么办 |
|---|---|---|
| 卡片有「⚠ 内容不完整」 | 抓到的是服务端空壳 | 启用 browser 容器 |
| 有封面没视频 | 渲染后也没拿到直链 | 看 worker 日志有没有 `[browser] 探测视频 … 命中 N 个` |
| 命中 0 个 | 视频要点击播放才请求 | 已自动尝试点播放控件；仍不行多半是风控，需要登录 Cookie（设置 → 站点凭据） |

## 解析全失败也不丢视频

如果 adapter 全挂、generic 也抽不出正文，但页面是视频站（抖音/小红书）
且浏览器容器可用：capture 会调 `/video` 探测媒体流，命中就**按视频条目保存**
（标题取页面 title、封面取 og:image），而不是只留一个裸链接。

## 网络层拦图（比选择器可靠）

小红书服务端 HTML 实测：`noteDetailMap` 是**空对象**、`firstNoteId` 是空串 ——
服务端确实什么数据都不给。所以只能靠浏览器。

但 DOM 选择器会随改版失效。所以浏览器容器的 `/video` 端点现在**同时收集图片**：
页面加载时一定请求了那些图，在网络层按 `content-type: image/*` 拦，
再按体积过滤（< 8KB 的多半是角标），比猜 class 名稳。

capture 里解析失败时的兜底逻辑变成：

```
adapter 全失败
  → 浏览器探测
      ├─ 有 mp4  → 存成视频条目（图片一并带上）
      └─ 只有图  → 存成图片条目
```

## 小红书图片为什么抓不到

两个独立原因，都已处理：

| 原因 | 处理 |
|---|---|
| **懒加载**：没滚动到时 `src` 是 `data:` 占位，真地址在 `data-src` / `srcset` | 三个属性都读；`srcset` 取第一个；`data:`/`blob:` 直接跳过 |
| **选择器改版**：旧选择器（swiper/slider/img-container）全落空 | 补到 11 个候选；**DOM 有标题/正文但没图时**，再从整页 HTML 正则捞 `xhscdn` 地址 |

⚠️ 那个"从 HTML 捞图"有个前提：**DOM 必须已有文字证据**（标题或正文）。
否则服务端空壳页里散落的 `xhscdn` 地址会让"没有内容"被误判成"有图"，
反而短路掉 `__INITIAL_STATE__` 和 meta 两条路（上一版就是这么回归的，
xhs 自检直接挂了 8 项）。

## 已知限制

| 限制 | 说明 |
|---|---|
| 不转码 | 浏览器只认 H.264/AAC 的 mp4；某些站给 H.265 或纯 m3u8 时会放不出来。要解决得引入 ffmpeg |
| m3u8 不合并 | 命中 m3u8 时只能拿到播放列表，不能直接存成文件（需要 ffmpeg 拉流合并） |
| 抖音可能带水印 | 网页播放器放的往往是带水印流；不额外调 detail 接口 |
| 链接有时效 | 直链带签名，解析后要尽快下载（我们是同步下载，所以没问题） |
| 视频号未做 | 需要 PC 微信 + MITM 代理桥接，先搁置 |
| 无时长/分辨率 | 没装 ffprobe，卡片上不显示时长 |
| B站未做 | 音视频分离，必须 ffmpeg |

## 自检

`packages/core/test/video-meta.check.ts`（19 项）：`__INITIAL_STATE__` 的括号配对
（字符串里的 `}` 不能提前结束）、裸 `undefined` 容错、小红书 originVideoKey 拼接、
只有签名 url 时的兜底、抖音 HTML 兜底、无视频时返回 null。

## 下一步

- `P12d 视频号`：桥接 Windows 上的 wx_channels_download（本机 HTTP API）
- `P12e 配额`：总量上限 + 清理策略
- 如果以后要支持 m3u8 / H.265，就得装 ffmpeg，那是另一个决定
