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
