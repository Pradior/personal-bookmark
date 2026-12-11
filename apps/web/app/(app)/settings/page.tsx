import Link from 'next/link';
import { ping } from '@pb/db';
import AccentPicker from '@/components/AccentPicker';
import ClassifyPanel from '@/components/ClassifyPanel';
import CredentialManager from '@/components/CredentialManager';
import ExportPanel from '@/components/ExportPanel';
import FeedManager from '@/components/FeedManager';
import ImportPanel from '@/components/ImportPanel';
import IosNativeSettingsCard from '@/components/IosNativeSettingsCard';
import LogoutButton from '@/components/LogoutButton';
import MaintenancePanel from '@/components/MaintenancePanel';
import PasswordManager from '@/components/PasswordManager';
import QuickSavePanel from '@/components/QuickSavePanel';
import ThemeSwitch from '@/components/ThemeSwitch';
import TokenManager from '@/components/TokenManager';
import { APP_VERSION, env } from '@/lib/env';
import { resolveBaseUrl } from '@/lib/baseUrl';
import { authenticate } from '@/lib/session';
import { listCollections } from '@/lib/taxonomy';

export const dynamic = 'force-dynamic';

/**
 * 设置页的分区
 *
 * 为什么用 `?tab=` 而不是子路由：
 * 设置项之间不共享状态，也不需要独立的 URL 语义；一个 query 参数就够，
 * 而且能在同一页里保留「服务端组件」——所有数据（凭据数量、DB 状态）都在服务端取完，
 * 不需要为了切 tab 变成全客户端渲染。
 */
const SECTIONS = [
  { id: 'overview', label: '概览' },
  { id: 'appearance', label: '外观' },
  { id: 'security', label: '账户与安全' },
  { id: 'sources', label: '采集来源' },
  { id: 'feeds', label: 'RSS 订阅' },
  { id: 'classify', label: '自动分类' },
  { id: 'maintenance', label: '链接体检' },
  { id: 'export', label: '数据与备份' },
  { id: 'about', label: '系统信息' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

function Panel({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel">
      <h2 className="panel-title">{title}</h2>
      {desc ? <p className="panel-desc">{desc}</p> : null}
      {children}
    </section>
  );
}

type Props = { searchParams: Promise<{ tab?: string }> };

export default async function SettingsPage({ searchParams }: Props) {
  const auth = await authenticate();
  const dbReady = await ping();
  const { tab } = await searchParams;
  // 对外地址：优先用 PUBLIC_BASE_URL，否则按当前访问地址推断
  // （默认值是 localhost:3000，直接显示会让人以为配错了）
  const baseUrl = await resolveBaseUrl();

  const section: SectionId =
    SECTIONS.find((s) => s.id === tab)?.id ?? 'overview';
  const current = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
  const collections =
    section === 'feeds' ? await listCollections().catch(() => []) : [];

  return (
    <div className="settings-shell">
      <nav className="settings-nav" aria-label="设置分区">
        <div className="settings-nav-title">设置</div>
        {SECTIONS.map((item) => (
          <Link
            key={item.id}
            href={item.id === 'overview' ? '/settings' : `/settings?tab=${item.id}`}
            className={item.id === section ? 'is-active' : undefined}
            aria-current={item.id === section ? 'page' : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="settings-content">
        <header className="settings-head">
          <h1>{current.label}</h1>
        </header>

        {section === 'overview' ? (
          <>
            <IosNativeSettingsCard />

            <Panel title="账户" desc="单用户实例，只有一个管理员。">
              <dl className="kv">
                <dt>登录方式</dt>
                <dd>{auth?.method === 'pat' ? '访问令牌（PAT）' : '会话 Cookie'}</dd>
                <dt>权限</dt>
                <dd className="mono">{auth?.scopes.join(', ') ?? '—'}</dd>
                <dt>数据库</dt>
                <dd>
                  {dbReady ? (
                    <span style={{ color: 'var(--accent)' }}>已连接</span>
                  ) : (
                    <span style={{ color: 'var(--warn)' }}>未连接</span>
                  )}
                </dd>
                <dt>版本</dt>
                <dd className="mono">{APP_VERSION}</dd>
              </dl>
              <div style={{ marginTop: 12 }}>
                <LogoutButton />
              </div>
            </Panel>

            <Panel title="快速上手" desc="三条常用入口，点进去就能配。">
              <div className="settings-links">
                <Link href="/settings?tab=appearance">换成你喜欢的强调色</Link>
                <Link href="/settings?tab=sources">手机怎么一键保存</Link>
                <Link href="/settings?tab=security">给扩展 / 快捷指令生成令牌</Link>
                <Link href="/settings?tab=classify">看自动分类都打了什么标签</Link>
              </div>
            </Panel>
          </>
        ) : null}

        {section === 'appearance' ? (
          <>
            <Panel
              title="主题"
              desc="三档明暗：浅色 / 深色 / 护眼。选「自动」跟随系统。"
            >
              <ThemeSwitch />
            </Panel>

            <Panel
              title="强调色"
              desc="按钮、链接、选中态的配色。每个色在不同主题下都有一套深浅值，切主题不会变得刺眼。"
            >
              <AccentPicker />
            </Panel>
          </>
        ) : null}

        {section === 'security' ? (
          <>
            <Panel title="登录密码" desc="修改管理员密码。改完所有设备都会退出登录。">
              <PasswordManager />
            </Panel>

            <Panel
              title="访问令牌"
              desc="给浏览器扩展、iOS 快捷指令、脚本用的长期凭据。库里只存哈希，明文只显示一次。"
            >
              <TokenManager />
              <div className="code-block" style={{ marginTop: 16 }}>
                <div className="code-label">验证一下（换成你自己的 token）</div>
                <pre>{`curl -s ${env.publicBaseUrl}/api/v1/items \\
  -H "Authorization: Bearer pb_你的令牌" | jq`}</pre>
              </div>
            </Panel>
          </>
        ) : null}

        {section === 'sources' ? (
          <>
            <Panel
              title="手机保存"
              desc="把「复制链接」之后的动作压成一次点击：快捷指令 + 轻点背面。"
            >
              <QuickSavePanel />
            </Panel>

            <Panel
              title="站点凭据（Cookie）"
              desc="有些站点未登录只返回空壳页面（小红书最明显），贴一份登录后的 Cookie 才能抓到正文。用 AUTH_SECRET 加密后入库，界面里只显示长度。"
            >
              <CredentialManager />
              <div className="code-block" style={{ marginTop: 16 }}>
                <div className="code-label">怎么拿到 Cookie</div>
                <pre>{`1. 浏览器登录该站点，打开任意一篇内容页
2. F12 → Network → 刷新页面 → 点第一个文档请求
3. 找到 Request Headers 里的 Cookie，整行复制
4. 粘到上面，域名填主域（xiaohongshu.com 能匹配 www 子域）

⚠ Cookie 会过期，抓不到就重新复制一次。
⚠ 不要用账号密码：这些站点登录要短信/扫码，自动登录还会触发风控。`}</pre>
              </div>
            </Panel>
          </>
        ) : null}

        {section === 'feeds' ? (
          <Panel
            title="RSS / Atom 订阅"
            desc="订阅博客、Newsletter 或信息源，一键拉取最新文章并自动去重进入「未读」。"
          >
            <FeedManager collections={collections} />
          </Panel>
        ) : null}

        {section === 'classify' ? (
          <Panel
            title="自动分类"
            desc="L1 确定性规则：采集时按域名与关键词自动打标签。只加不删，最多 3 个。"
          >
            <ClassifyPanel
              llm={{
                enabled: process.env.LLM_CLASSIFY === 'true',
                hasKey: Boolean(process.env.DEEPSEEK_API_KEY),
                model: process.env.LLM_MODEL ?? 'deepseek-chat',
              }}
            />
          </Panel>
        ) : null}

        {section === 'maintenance' ? (
          <Panel
            title="链接体检与重复清理"
            desc="排查标题重复的摘取副本，并批量探测原文地址是否已失效（404/超时）。"
          >
            <MaintenancePanel />
          </Panel>
        ) : null}

        {section === 'export' ? (
          <>
            <Panel
              title="批量导入"
              desc="从浏览器书签、Cubox、Karakeep、Pocket 或纯文本链接批量迁移进来。"
            >
              <ImportPanel />
            </Panel>

            <Panel
              title="导出与备份"
              desc="把内容变成能离开这个应用的文件。导出的是一份只读快照，不影响当前数据。"
            >
              <ExportPanel />
            </Panel>
          </>
        ) : null}

        {section === 'about' ? (
          <Panel title="系统信息">
            <dl className="kv">
              <dt>应用名</dt>
              <dd>{env.appName}</dd>
              <dt>版本</dt>
              <dd className="mono">{APP_VERSION}</dd>
              <dt>数据库</dt>
              <dd>
                {dbReady ? (
                  <span style={{ color: 'var(--accent)' }}>已连接</span>
                ) : (
                  <span style={{ color: 'var(--warn)' }}>未连接</span>
                )}
              </dd>
              <dt>对外地址</dt>
              <dd className="mono">
                {baseUrl.baseUrl}
                <span className="subtle" style={{ marginLeft: 6, fontSize: 11.5 }}>
                  {baseUrl.configured ? '（PUBLIC_BASE_URL）' : '（按当前访问地址推断）'}
                </span>
              </dd>
              <dt>配置目录</dt>
              <dd className="mono">{env.configDir}</dd>
              <dt>资源目录</dt>
              <dd className="mono">{env.assetsDir}</dd>
            </dl>
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
