import { headers } from 'next/headers';

/**
 * 手机保存的配置面板
 *
 * 为什么把地址直接显示出来：手机快捷指令里要填的是一条完整 URL，
 * 让人自己去拼 host/端口/token 是最容易填错的一步。这里按当前访问地址
 * 推出来，复制即可。
 *
 * 注意：显示 token 明文是不做的 —— 令牌只在创建时显示一次（这是对的，
 * 和 PAT 的通用做法一致）。这里只提示去哪生成、怎么填。
 */
export default async function QuickSavePanel() {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  const base = `${proto}://${host}`;

  const postUrl = `${base}/api/v1/capture/quick`;

  return (
    <div className="quick-save">
      <p className="subtle" style={{ fontSize: 12.5, lineHeight: 1.7, marginTop: 0 }}>
        手机上的目标：<strong>复制链接 → 一次点击 → 存好</strong>。不需要打开浏览器、
        不需要切 App、不需要粘贴。
      </p>

      <ol className="quick-save-steps">
        <li>
          在上面「访问令牌」里生成一个令牌（权限含 <span className="mono">capture</span>
          ），复制它——只显示一次。
        </li>
        <li>
          打开 iPhone 的「快捷指令」App → 新建 → 添加两个操作：
          <div className="quick-save-code">
            <div>
              <span className="mono">1. 获取剪贴板</span>
            </div>
            <div>
              <span className="mono">2. 获取 URL 内容</span>
            </div>
          </div>
          「获取 URL 内容」里填：
          <div className="quick-save-code">
            <div>
              URL：<span className="mono">{postUrl}</span>
            </div>
            <div>
              方法：<span className="mono">POST</span>
            </div>
            <div>
              请求体：<span className="mono">文本</span> → 选上一步的「剪贴板」
            </div>
            <div>
              头部：<span className="mono">Authorization</span> ={' '}
              <span className="mono">Bearer 你的令牌</span>
            </div>
          </div>
        </li>
        <li>
          给它起个名字（比如「存到个人bookmark」），然后在
          <span className="mono">设置 → 辅助功能 → 触控 → 轻点背面</span>
          里绑成「轻点两下」。
        </li>
      </ol>

      <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7 }}>
        之后在微信里看文章：右上角 <span className="mono">···</span> → 复制链接 →
        轻点手机背面两下 → 完成。同一套动作也适用于「随手记一句话」（剪贴板里没有链接时
        会存成速记）。
      </p>

      <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7 }}>
        如果你有企业微信，还有个更省的办法：<strong>转发一次就存档</strong>——
        把文章转发给一个自建应用即可。配置见 <span className="mono">docs/wecom-bot.md</span>。
      </p>

      <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7 }}>
        也可以把令牌放到 URL 里省掉一个头部（<span className="mono">?token=</span>
        ），但 URL 会进访问日志和浏览器历史，<strong>只建议在内网/Tailscale 里这么用</strong>。
      </p>
    </div>
  );
}
