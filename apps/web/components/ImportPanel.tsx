'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

type ImportResult = {
  totalFound: number;
  processed: number;
  truncated: boolean;
  imported: number;
  duplicates: number;
  failed: number;
  collectionsCreated: number;
};

/**
 * 批量书签导入面板（支持浏览器书签 HTML / Karakeep & Cubox & Pocket JSON / 纯文本链接）
 */
export default function ImportPanel() {
  const router = useRouter();
  const [createCollections, setCreateCollections] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;

    setBusy(true);
    setError(null);
    setResult(null);

    try {
      const content = await file.text();
      const res = await fetch('/api/v1/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          content,
          filename: file.name,
          createCollections,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | (ImportResult & { error?: { message?: string } })
        | null;

      if (!res.ok) {
        setError(data?.error?.message ?? `导入失败（HTTP ${res.status}）`);
        return;
      }
      if (data) {
        setResult(data);
        router.refresh();
      }
    } catch {
      setError('读取或上传文件失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="subtle" style={{ margin: 0 }}>
        支持 Chrome / Edge / Safari 导出的 <strong>书签 HTML</strong>、Karakeep / Cubox / Pocket / 本应用导出的{' '}
        <strong>JSON</strong>，以及每行一个链接的 <strong>TXT</strong> 文件（单次最多 300 条，自动去重）。
      </p>

      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
        <input
          type="checkbox"
          checked={createCollections}
          onChange={(e) => setCreateCollections(e.target.checked)}
        />
        <span>按书签文件夹自动创建对应「集合」</span>
      </label>

      <div>
        <label className="btn btn-primary" style={{ cursor: busy ? 'wait' : 'pointer' }}>
          {busy ? '正在解析并入队…' : '选择文件开始导入'}
          <input
            type="file"
            accept=".html,.htm,.json,.txt,text/html,application/json,text/plain"
            onChange={(e) => void onFile(e)}
            disabled={busy}
            style={{ display: 'none' }}
          />
        </label>
      </div>

      {error ? <p className="form-error">{error}</p> : null}

      {result ? (
        <div className="banner" style={{ margin: 0 }}>
          <div>
            <strong>导入完成：</strong>共解析 {result.totalFound} 条，新增入队{' '}
            <strong>{result.imported}</strong> 条，重复跳过 {result.duplicates} 条
            {result.failed > 0 ? `，失败 ${result.failed} 条` : ''}
            {result.collectionsCreated > 0 ? `，新建 ${result.collectionsCreated} 个集合` : ''}。
            {result.truncated ? '（超出单次 300 条上限，可分批导入剩余部分）' : ''}
          </div>
        </div>
      ) : null}
    </div>
  );
}
