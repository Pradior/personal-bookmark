# 代码卫生约定

这份文档记录「哪些东西是刻意保留的重复」和「共享代码放在哪」，
避免下次体检又把这些当成垃圾删掉、或者再写出第三份实现。

## 共享工具在哪

| 需要什么 | 用哪个 | 备注 |
|---|---|---|
| 相对时间（刚刚 / N 分钟前） | `lib/time.ts` 的 `relativeTime()` | 版本历史要多带时分时用 `describeRevision()`（内部转调它） |
| 侧栏计数徽标 | `components/Count.tsx` | Sidebar / NotebookNav / CollectionNav 共用 |
| 错误响应 | `lib/api.ts` 的 `ApiError` + `jsonError(err)` | 不要在别处再写一份 `jsonError(status, code, msg)` |
| keyset 分页 cursor | `lib/items.ts` 的 `encodeCursor/decodeCursor` | 路由里不要再内联实现 |
| Markdown → HTML | `@pb/core/markdown` | 唯一实现，标题会带锚点 id |
| HTML → Markdown | `lib/htmlToMarkdown.ts` | 导出与富文本保存共用 |
| 图片两档变体 | core 的 `@pb/core/image`（worker）/ `lib/noteAttachments.ts`（web） | **刻意两份**，见下 |

## 刻意保留的重复

### 1. 图片渲染两份（core/imageVariants.ts 与 web/lib/noteAttachments.ts）

**不要合并。** 试过一次把 web 改成 `import { renderVariants } from '@pb/core/image'`，
`next build` 立刻报：

```
Can't resolve '@img/sharp-libvips-dev/include'
Can't resolve '@img/sharp-wasm32/versions'
```

core 的 `node_modules/sharp` 里那些可选依赖会被 webpack 当运行时依赖解析。
所以 web 侧必须有一份不经过 core 的 sharp 调用；两边都用
`@pb/core` 导出的 `normalizeMime` / `extForMime` / `DEFAULT_RENDER`，规则不会漂。

### 2. Markdown 渲染是自己写的（不是引库）

见 `packages/core/src/markdown.ts` 文件头：引通用库要多几百 KB，
而且「先转义再套语法」这个顺序是安全边界，自己写更好控。

## 已清理（别再加回来）

| 东西 | 为什么删 |
|---|---|
| `components/SaveBox.tsx` | 收件箱换成弹窗后没人引用 |
| `lib/noteText.ts` | 速记移除后没人引用 |
| 侧栏两个 `disabled` 占位按钮 | Sprint 1/3 的预留，从没有功能 |
| `jsonError` 的重复实现 | assetResponse 那份换成抛 `ApiError` |
| 重复的 cursor 编码 | items 路由改用 lib/items 的 |
| 本地 `Count` / `formatWhen` / `clamp01` | 收敛到共享模块 |
| 10 个没人用的导出 | `IconX`/`IconPlus`/`IconHeading2`/`jsonOk`/`countTrashed`/`canvasCountsByKind`/`countItemsByStatus`/`hasScope`/`setItemCollection` |
| `styled-jsx` 依赖 | 全项目 0 引用 |
| ~8KB 死 CSS | SaveBox、键盘提示、旧目录树、从未用上的实验样式 |

## srcdoc 与 CSS 变量（踩过的坑）

`<iframe srcdoc={buildDoc(html)}>` 每次 React 重渲染都会**重新求值**这个字符串，
得到内容相同但引用不同的新字符串 → React 重设 srcdoc → iframe 重新加载 →
之前通过 `contentDocument` 设的 CSS 变量全部丢失。

实测：设成 24px，300ms 后回到 18px。

**规则：**
- srcdoc 必须用 `useMemo` 固定，依赖只放真正影响内容的项
- 排版偏好要**内联进 buildDoc 的 <style>**，而不是事后改变量
- 事后改变量只能作为兜底（跨重载），不能作为唯一手段

对应自检：`pnpm --filter @pb/web check:reader-browser`（需要本机装 Chrome）。

## 体检怎么做

```bash
# 1) 未使用的变量/导入（TS 自带能力）
cd apps/web
node ../../node_modules/typescript/bin/tsc --noEmit --noUnusedLocals --noUnusedParameters

# 2) 孤儿文件 / 死 CSS / 重复实现
#    用一次性脚本扫（不在仓库里保留，避免又变成"垃圾"）

# 3) 三项必过
pnpm -r typecheck && pnpm check && pnpm --filter @pb/web build
```
