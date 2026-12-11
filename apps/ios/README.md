# 个人Bookmark iOS 客户端（自签 IPA）

极薄 SwiftUI 原生壳（`WKWebView` + 系统 **Share Extension 分享扩展** + 原生触觉反馈 + `SFSafariViewController` 外链），通过 GitHub Actions `macos-latest` 自动构建无签名 `.ipa`，**无需本地 Mac**。

## 一键云端打包 `.ipa`

1. 打开 GitHub 仓库 → **Actions** → 左侧选择 **Build iOS IPA**。
2. 点击右侧 **Run workflow**（版本号与 Bundle ID 可保持默认），等待约 2~3 分钟。
3. 运行完成后，在页面底部的 **Artifacts** 下载产物，里面包含两份 `.ipa`：
   - **`PersonalBookmark-full.ipa`**：完整版（主 App + 系统分享扩展「存到个人Bookmark」），推荐 **TrollStore（巨魔）** 或 **一年个人证书（轻松签 / 全能签 / Feather）** 使用。
   - **`PersonalBookmark-lite.ipa`**：精简版（仅主 App，占 **1 个 App ID**），推荐 **免费 Apple ID（SideStore / AltStore）** 使用；分享采集继续配合已有快捷指令即可。

> 也可以推送 `ios-v1.0.0` 格式的 Git Tag，CI 会自动创建 GitHub Release 并把两份 `.ipa` 挂在下载区。

## 首次使用配置

1. 打开 App，填写你的 NAS 服务地址（如 `https://personal-bookmark.pradior-home.top:18889`），点 **测试服务器连接** 确认连通。
2. 若使用 `full` 版系统分享扩展，前往网页 **设置 → 访问令牌** 生成一个 `pb_...` 令牌填入「访问令牌（PAT）」栏。
3. 点击 **保存并进入**，之后登录态持久保存在原生 `WKWebView` 中；服务端更新网页功能时 App 自动同步，无需重签。
4. 后续如需更换服务器地址或更新令牌，在 App 内进入 **设置 → iOS 客户端设置** 即可随时修改。
