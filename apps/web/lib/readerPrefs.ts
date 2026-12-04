/**
 * 阅读器偏好（字号 / 行高 / 对齐 / 字体）
 *
 * 之前只有字号与行高，且 DetailPane 与 ReaderBody 各写一份 loadPrefs，
 * 键名一样但校验规则不同 —— "右栏调过字号，独立阅读页不认"就是这么来的。
 * 现在统一在这里，四个维度一起存。
 */

export const FONT_STEPS = [16, 18, 20, 22] as const;
export const LINE_STEPS = [1.6, 1.85, 2.05] as const;

export type ReaderAlign = 'left' | 'justify';

/**
 * 字体选项。
 *
 * 全部是**系统已装或可安全降级**的字体栈，不加载网络字体 ——
 * 阅读正文加载一个几百 KB 的 webfont 不值得，而且离线就废了。
 */
export const FONT_FAMILIES = [
  {
    id: 'system',
    label: '系统字体',
    stack: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  { id: 'avenir', label: 'Avenir', stack: 'Avenir, "Avenir Next", "Segoe UI", sans-serif' },
  { id: 'georgia', label: 'Georgia', stack: 'Georgia, "Times New Roman", serif' },
  { id: 'palatino', label: 'Palatino', stack: 'Palatino, "Palatino Linotype", "Book Antiqua", serif' },
  { id: 'times', label: 'Times New Roman', stack: '"Times New Roman", Times, serif' },
] as const;

export type ReaderFont = (typeof FONT_FAMILIES)[number]['id'];

export type ReaderPrefs = {
  font: number;
  line: number;
  align: ReaderAlign;
  family: ReaderFont;
};

const STORAGE_KEY = 'pb.reader.prefs';

export const DEFAULT_PREFS: ReaderPrefs = {
  font: 18,
  line: 1.85,
  align: 'left',
  family: 'system',
};

/** 取字体栈；未知 id 一律回系统字体 */
export function fontStackOf(family: ReaderFont): string {
  return FONT_FAMILIES.find((f) => f.id === family)?.stack ?? FONT_FAMILIES[0].stack;
}

/**
 * 越界/缺字段一律回默认。
 * 一个坏值会让正文变成 2px 或 200px，所以每个维度都要校验。
 */
export function loadPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;

    const font = Number(parsed.font);
    const line = Number(parsed.line);

    return {
      font: (FONT_STEPS as readonly number[]).includes(font) ? font : DEFAULT_PREFS.font,
      line: (LINE_STEPS as readonly number[]).includes(line) ? line : DEFAULT_PREFS.line,
      align: parsed.align === 'justify' ? 'justify' : 'left',
      family: FONT_FAMILIES.some((f) => f.id === parsed.family)
        ? (parsed.family as ReaderFont)
        : 'system',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* 隐私模式忽略 */
  }
}
