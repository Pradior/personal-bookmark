import { DEFAULT_RULES } from '@pb/core/classify';
import { listTags } from '@/lib/taxonomy';

/**
 * 自动分类（L1 规则）的说明与命中情况
 *
 * 服务端组件：规则本身来自代码，条目数是现查的。
 *
 * 为什么没有"编辑规则"的 UI：规则目前写死在 `packages/core/src/classify.ts`。
 * 做成可视化编辑器需要一整套校验与预览（改错一条规则会静默影响所有新条目），
 * 那是独立一块工作。这里先让人能看清"到底有哪些规则、各自命中了多少"，
 * 出问题时至少能判断是规则不准还是标签没用起来。
 */
export default async function ClassifyPanel({
  llm,
}: {
  llm: { enabled: boolean; hasKey: boolean; model: string };
}) {
  // 数据库不可用时不要整页崩，按空处理
  const tags = await listTags(200).catch(() => []);
  const countByTag = new Map(tags.map((t) => [t.name, t.count]));

  return (
    <div className="classify-panel">
      <table className="table">
        <thead>
          <tr>
            <th>规则</th>
            <th>标签</th>
            <th>命中依据（示例）</th>
            <th style={{ textAlign: 'right' }}>条目数</th>
          </tr>
        </thead>
        <tbody>
          {DEFAULT_RULES.map((rule) => {
            const tag = rule.action.tags?.[0] ?? '—';
            const keys = [
              ...(rule.match.hosts ?? []).map((h) => `域名 ${h}`),
              ...(rule.match.titleAny ?? []).slice(0, 4),
            ]
              .slice(0, 5)
              .join('、');

            return (
              <tr key={rule.name}>
                <td>{rule.name}</td>
                <td>
                  <span className="tag is-small">{tag}</span>
                </td>
                <td className="subtle" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {keys || '—'}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {countByTag.get(tag) ?? 0}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7, marginTop: 12 }}>
        L1 是**确定性规则**：域名 5 分、标题关键词 3 分、正文关键词 1 分，
        每条最多加 3 个标签，且只加不删（手动标签永不被覆盖）。
        <br />
        规则写死在 <span className="mono">packages/core/src/classify.ts</span>，
        改规则需要改代码。想给存量条目补标签：
        <br />
        <span className="mono">
          docker compose exec -T pb-worker node /app/node_modules/tsx/dist/cli.mjs
          /app/scripts/classify-existing.mts
        </span>
      </p>

      <div className="classify-llm">
        <div>
          <strong style={{ fontSize: 13 }}>L3 · LLM 打标</strong>
          <span className={`badge${llm.enabled && llm.hasKey ? ' is-on' : ''}`}>
            {llm.enabled ? (llm.hasKey ? '已启用' : '缺 API Key') : '未启用'}
          </span>
        </div>
        <p className="subtle" style={{ fontSize: 11.5, lineHeight: 1.7, margin: '4px 0 0' }}>
          模型 <span className="mono">{llm.model}</span>，采集完成后对正文节选做一次分类，
          只在词表内选 1–3 个标签。**默认关闭**——每次采集都会产生一次 API 调用。
          <br />
          开启方法：在 <span className="mono">.env</span> 里设{' '}
          <span className="mono">LLM_CLASSIFY=true</span> 并填{' '}
          <span className="mono">DEEPSEEK_API_KEY</span>，然后重启 pb-worker。
          <br />
          隐私：集合设了「不送云端」的内容不会被发送。
        </p>
      </div>
    </div>
  );
}
