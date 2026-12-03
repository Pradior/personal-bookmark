/**
 * 多维表格的纯规则（字段定义、取值校验、排序/筛选、CSV）
 *
 * 抽出来的理由：这些判断错了不会报错，只会悄悄弄坏数据 ——
 *   - 改字段类型后旧值还在，界面显示成空白，用户以为丢数据
 *   - 排序把空值排在最前，看起来像"表格乱了"
 *   - CSV 里带逗号/换行的单元格没转义，导出的文件打不开
 */

export type FieldType = 'text' | 'number' | 'select' | 'checkbox' | 'date' | 'url';

export type FieldDef = {
  id: string;
  name: string;
  type: FieldType;
  /** select 的候选值 */
  options?: string[];
};

export type CellValue = string | number | boolean | null;
export type RowData = Record<string, CellValue>;

export const FIELD_TYPES: { type: FieldType; label: string }[] = [
  { type: 'text', label: '文本' },
  { type: 'number', label: '数字' },
  { type: 'select', label: '单选' },
  { type: 'checkbox', label: '勾选' },
  { type: 'date', label: '日期' },
  { type: 'url', label: '链接' },
];

export function isFieldType(value: string): value is FieldType {
  return FIELD_TYPES.some((f) => f.type === value);
}

/** 新字段的默认值 */
export function defaultValueFor(type: FieldType): CellValue {
  if (type === 'number') return null;
  if (type === 'checkbox') return false;
  return '';
}

/**
 * 校验并规范化一个单元格的值。
 *
 * 返回 `null` 表示"这个值不合法，应当**保留原值**"（而不是写坏它）。
 */
export function coerceCell(field: FieldDef, raw: unknown): CellValue | null {
  switch (field.type) {
    case 'text':
    case 'url':
      return typeof raw === 'string' ? raw.slice(0, 2000) : null;
    case 'select': {
      if (typeof raw !== 'string') return null;
      const allowed = field.options ?? [];
      if (raw === '') return '';
      // 不在候选里就不写（避免脏值让下拉框看不出选中项）
      return allowed.includes(raw) ? raw : null;
    }
    case 'number': {
      if (raw === '' || raw === null) return null;
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
      if (typeof raw === 'string') {
        const n = Number(raw.trim());
        return Number.isFinite(n) ? n : null;
      }
      return null;
    }
    case 'checkbox':
      return typeof raw === 'boolean' ? raw : raw === 'true' ? true : raw === 'false' ? false : null;
    case 'date': {
      if (typeof raw !== 'string') return null;
      if (raw === '') return '';
      // 只认 YYYY-MM-DD，避免时区把日期整体挪一天
      return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
    }
    default:
      return null;
  }
}

/** 规范化整行的 data：非法字段丢弃、缺字段补默认值 */
export function normalizeRowData(fields: FieldDef[], raw: Record<string, unknown>): RowData {
  const out: RowData = {};
  for (const field of fields) {
    const present = Object.prototype.hasOwnProperty.call(raw ?? {}, field.id);
    if (!present) {
      out[field.id] = defaultValueFor(field.type);
      continue;
    }

    const coerced = coerceCell(field, raw[field.id]);
    if (coerced === null) {
      // 非法值：文本/链接退成空串（用户明显是想清空），其它退成默认值
      out[field.id] =
        field.type === 'text' || field.type === 'url' ? '' : defaultValueFor(field.type);
    } else {
      out[field.id] = coerced;
    }
  }
  return out;
}

/** 单元格显示文本（表格、搜索、CSV 共用一套，避免三处不一致） */
export function cellText(field: FieldDef, value: CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (field.type === 'checkbox') return value ? '✓' : '';
  return String(value);
}

export type SortSpec = { fieldId: string; desc: boolean };

/**
 * 排序。
 *
 * 空值**永远排在最后**（不论升降序）：否则一列里有几个没填，
 * 升序时表格开头全空、降序时结尾全空，看起来都像坏了。
 */
export function sortRows<T extends { data: RowData }>(
  rows: T[],
  fields: FieldDef[],
  sort: SortSpec | null,
): T[] {
  if (!sort) return rows;
  const field = fields.find((f) => f.id === sort.fieldId);
  if (!field) return rows;

  const withIndex = rows.map((row, index) => ({ row, index }));
  withIndex.sort((a, b) => {
    const av = a.row.data[field.id];
    const bv = b.row.data[field.id];
    const aEmpty = av === null || av === undefined || av === '';
    const bEmpty = bv === null || bv === undefined || bv === '';
    if (aEmpty && bEmpty) return a.index - b.index;
    if (aEmpty) return 1;
    if (bEmpty) return -1;

    let cmp = 0;
    if (field.type === 'number') {
      cmp = Number(av) - Number(bv);
    } else if (field.type === 'checkbox') {
      cmp = (av ? 1 : 0) - (bv ? 1 : 0);
    } else {
      cmp = String(av).localeCompare(String(bv), 'zh-Hans-CN');
    }
    if (cmp === 0) return a.index - b.index;
    return sort.desc ? -cmp : cmp;
  });

  return withIndex.map((x) => x.row);
}

/** 全局搜索：任一单元格包含关键词即命中（不区分大小写） */
export function filterRows<T extends { data: RowData }>(
  rows: T[],
  fields: FieldDef[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return rows;
  return rows.filter((row) =>
    fields.some((field) => cellText(field, row.data[field.id]).toLowerCase().includes(q)),
  );
}

/** CSV 单元格转义：逗号、引号、换行都要处理 */
export function csvCell(text: string): string {
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(fields: FieldDef[], rows: { data: RowData }[]): string {
  const header = fields.map((f) => csvCell(f.name)).join(',');
  const body = rows.map((row) =>
    fields.map((f) => csvCell(cellText(f, row.data[f.id]))).join(','),
  );
  // Excel 打开 UTF-8 CSV 需要 BOM，否则中文乱码
  return `\uFEFF${[header, ...body].join('\r\n')}\r\n`;
}

/** 新建表格时给的默认列 */
export function defaultFields(): FieldDef[] {
  return [
    { id: 'f_name', name: '名称', type: 'text' },
    { id: 'f_status', name: '状态', type: 'select', options: ['待开始', '进行中', '已完成'] },
    { id: 'f_due', name: '截止', type: 'date' },
    { id: 'f_done', name: '完成', type: 'checkbox' },
  ];
}

/** 字段定义是否合法（防止前端传来畸形 JSON 把表格搞崩） */
export function isValidFields(input: unknown): input is FieldDef[] {
  if (!Array.isArray(input)) return false;
  if (input.length > 50) return false;
  const ids = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'object' || item === null) return false;
    const field = item as Partial<FieldDef>;
    if (typeof field.id !== 'string' || field.id.length === 0 || field.id.length > 64) return false;
    if (typeof field.name !== 'string' || field.name.length === 0 || field.name.length > 60) return false;
    if (typeof field.type !== 'string' || !isFieldType(field.type)) return false;
    if (field.options !== undefined) {
      if (!Array.isArray(field.options) || field.options.length > 100) return false;
      if (!field.options.every((o) => typeof o === 'string' && o.length <= 60)) return false;
    }
    if (ids.has(field.id)) return false;
    ids.add(field.id);
  }
  return true;
}
