import Link from 'next/link';

/**
 * 数据与导出
 *
 * 为什么把「导出」放在设置里、而且用普通链接：导出是几百 MB 的 zip，
 * 用 fetch + blob 很容易把手机浏览器搞崩；<a href> 让浏览器自己流式下载。
 */
export default function ExportPanel() {
  return (
    <div className="export-panel">
      <div className="export-actions">
        <a className="btn btn-primary" href="/api/v1/export?scope=all">
          导出全部（Markdown + 图片）
        </a>
        <a className="btn" href="/api/v1/export?scope=archived">
          只导出已归档
        </a>
      </div>

      <p className="subtle" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
        导出包是一个 zip，里面：
      </p>

      <table className="table">
        <thead>
          <tr>
            <th>路径</th>
            <th>内容</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="mono">items/*.md</td>
            <td>
              每条一篇 Markdown，带 YAML front matter（标题、链接、作者、标签、收藏时间）。
              <strong>直接用 Obsidian 当库打开就能读。</strong>
            </td>
          </tr>
          <tr>
            <td className="mono">assets/</td>
            <td>正文引用的图片（2000px webp）。原图本来就不落盘，所以包里是显示档。</td>
          </tr>
          <tr>
            <td className="mono">items.json</td>
            <td>全字段快照，重装或迁移用。</td>
          </tr>
          <tr>
            <td className="mono">highlights.md</td>
            <td>所有高亮汇总，便于整段回顾。</td>
          </tr>
        </tbody>
      </table>

      <p className="subtle" style={{ fontSize: 12, lineHeight: 1.7, marginTop: 10 }}>
        <strong>不包含</strong>：站点 Cookie、访问令牌、数据库本身。
        完整灾难恢复请用 <span className="mono">scripts/backup.sh</span>（pg_dump + data 目录），
        做法见 <span className="mono">docs/backup.md</span>。
      </p>

      <div className="export-backup">
        <strong style={{ fontSize: 13 }}>备份到 NAS 上</strong>
        <pre className="code-block">{`# 每天 3 点跑一次，保留 14 份
sudo ./scripts/backup.sh`}</pre>
        <p className="subtle" style={{ fontSize: 11.5, lineHeight: 1.7, margin: 0 }}>
          接到 UGOS 任务计划里即可。数据库目录<strong>不能热拷</strong>
          （运行中复制会得到损坏文件），脚本用 pg_dump 导出。
          <Link href="/settings?tab=export" style={{ marginLeft: 4 }}>
            说明
          </Link>
        </p>
      </div>
    </div>
  );
}
