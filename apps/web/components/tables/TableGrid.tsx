'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  cellText,
  defaultFields,
  filterRows,
  sortRows,
  toCsv,
  type FieldDef,
  type FieldType,
  type RowData,
  type SortSpec,
} from '@/lib/tableRules';

type Row = { id: string; data: RowData };

type Props = {
  tableId: string;
  name: string;
  fields: FieldDef[];
  rows: Row[];
};

/**
 * 多维表格的网格视图
 *
 * 取舍：
 *   - **单元格失焦才保存**（文本类），勾选/单选立即保存 ——
 *     每按一个键发一次请求在 NAS 上会明显卡顿
 *   - 排序与筛选都在前端做：一张表通常几百行，读全量再算比来回请求简单得多
 *   - 列定义可以改，但**删列不清理旧值**（误删恢复后数据还在）
 */
export default function TableGrid({ tableId, name, fields, rows }: Props) {
  const router = useRouter();
  const [sort, setSort] = useState<SortSpec | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldPanel, setFieldPanel] = useState(false);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<FieldType>('text');
  const [editingTitle, setEditingTitle] = useState(false);
  const [title, setTitle] = useState(name);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const visible = useMemo(
    () => sortRows(filterRows(rows, fields, query), fields, sort),
    [rows, fields, query, sort],
  );

  async function patchTable(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await fetch(`/api/v1/tables/${tableId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function patchCell(rowId: string, fieldId: string, value: unknown) {
    await fetch(`/api/v1/tables/${tableId}/rows/${rowId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: { [fieldId]: value } }),
    });
    router.refresh();
  }

  async function addRow() {
    setBusy(true);
    try {
      await fetch(`/api/v1/tables/${tableId}/rows`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: {} }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function removeRow(rowId: string) {
    if (!confirm('删除这一行？')) return;
    await fetch(`/api/v1/tables/${tableId}/rows/${rowId}`, { method: 'DELETE' });
    router.refresh();
  }

  async function addField() {
    const fieldName = newFieldName.trim();
    if (!fieldName) return;
    const field: FieldDef = {
      id: `f_${Math.random().toString(36).slice(2, 10)}`,
      name: fieldName.slice(0, 60),
      type: newFieldType,
      ...(newFieldType === 'select' ? { options: [] } : {}),
    };
    await patchTable({ fields: [...fields, field] });
    setNewFieldName('');
  }

  async function removeField(fieldId: string) {
    if (!confirm('删除这一列？行里的旧值会保留（误删后可恢复）。')) return;
    await patchTable({ fields: fields.filter((f) => f.id !== fieldId) });
  }

  function cycleSort(fieldId: string) {
    setSort((current) => {
      if (!current || current.fieldId !== fieldId) return { fieldId, desc: false };
      if (!current.desc) return { fieldId, desc: true };
      return null;
    });
  }

  function exportCsv() {
    const csv = toCsv(fields, visible);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name || '表格'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderCell(row: Row, field: FieldDef) {
    const value = row.data[field.id];

    if (field.type === 'checkbox') {
      return (
        <input
          type="checkbox"
          checked={value === true}
          onChange={(e) => void patchCell(row.id, field.id, e.target.checked)}
          aria-label={field.name}
        />
      );
    }

    if (field.type === 'select') {
      return (
        <select
          className="cell-input"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => void patchCell(row.id, field.id, e.target.value)}
          aria-label={field.name}
        >
          <option value="">—</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    }

    return (
      <input
        className="cell-input"
        type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
        defaultValue={value === null || value === undefined ? '' : String(value)}
        onBlur={(e) => {
          const raw = e.target.value;
          // 只有真的变了才发请求
          if (raw === (value === null || value === undefined ? '' : String(value))) return;
          void patchCell(row.id, field.id, field.type === 'number' ? raw : raw);
        }}
        // 失焦保存：每按一个键就发请求在 NAS 上会明显卡
        aria-label={field.name}
      />
    );
  }

  return (
    <div className="table-page">
      <div className="table-head">
        {editingTitle ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void patchTable({ name: title });
              setEditingTitle(false);
            }}
          >
            <input
              className="table-title-input"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => setEditingTitle(false)}
            />
          </form>
        ) : (
          <h1 className="table-title" onDoubleClick={() => setEditingTitle(true)} title="双击改名">
            {name}
          </h1>
        )}

        <div className="table-actions">
          <input
            className="input table-search"
            placeholder="筛选…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="筛选"
          />
          <button type="button" className="btn btn-sm" onClick={exportCsv} title="导出 CSV">
            导出
          </button>
          <button
            type="button"
            className={`btn btn-sm${fieldPanel ? ' is-on' : ''}`}
            onClick={() => setFieldPanel((v) => !v)}
          >
            字段
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void addRow()}>
            + 行
          </button>
        </div>
      </div>

      {fieldPanel ? (
        <div className="table-fields">
          <div className="table-fields-list">
            {fields.map((field) => (
              <span key={field.id} className="table-field-chip">
                {field.name}
                <button
                  type="button"
                  onClick={() => void removeField(field.id)}
                  aria-label={`删除字段 ${field.name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <form
            className="table-field-form"
            onSubmit={(e) => {
              e.preventDefault();
              void addField();
            }}
          >
            <input
              className="input"
              placeholder="新字段名"
              value={newFieldName}
              onChange={(e) => setNewFieldName(e.target.value)}
            />
            <select
              className="select"
              value={newFieldType}
              onChange={(e) => setNewFieldType(e.target.value as FieldType)}
            >
              <option value="text">文本</option>
              <option value="number">数字</option>
              <option value="select">单选</option>
              <option value="checkbox">勾选</option>
              <option value="date">日期</option>
              <option value="url">链接</option>
            </select>
            <button type="submit" className="btn btn-sm" disabled={busy}>
              添加列
            </button>
          </form>
          <p className="subtle" style={{ fontSize: 11 }}>
            单选列暂不支持在界面里维护候选项（默认空）——需要的话先建文本列，或在 API 里传 options。
          </p>
        </div>
      ) : null}

      <div className="table-scroll" ref={gridRef}>
        <table className="grid">
          <thead>
            <tr>
              <th className="row-no">#</th>
              {fields.map((field) => (
                <th key={field.id}>
                  <button type="button" className="th-sort" onClick={() => cycleSort(field.id)}>
                    {field.name}
                    {sort?.fieldId === field.id ? (sort.desc ? ' ↓' : ' ↑') : ''}
                  </button>
                </th>
              ))}
              <th className="row-del" />
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={fields.length + 2} className="grid-empty">
                  {rows.length === 0 ? '还没有行，点右上「+ 行」开始。' : '没有匹配的行。'}
                </td>
              </tr>
            ) : (
              visible.map((row, index) => (
                <tr key={row.id}>
                  <td className="row-no">{index + 1}</td>
                  {fields.map((field) => (
                    <td key={field.id} title={cellText(field, row.data[field.id])}>
                      {renderCell(row, field)}
                    </td>
                  ))}
                  <td className="row-del">
                    <button type="button" onClick={() => void removeRow(row.id)} aria-label="删除这一行">
                      ×
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="subtle table-hint">
        点表头排序（再点一次反向，第三次取消）；文本单元格失去焦点时保存。
        默认列：{defaultFields().map((f) => f.name).join(' / ')}
      </p>
    </div>
  );
}
