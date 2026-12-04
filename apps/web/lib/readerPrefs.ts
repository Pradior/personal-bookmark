/**
 * 阅读器偏好（字号 / 行高）
 *
 * 之前 DetailPane 与 ReaderBody 各写一份 loadPrefs：键名一样，
 * 但一处接受任意数字、一处只认步进值。结果是"右栏调过字号，
 * 独立阅读页不认"这种玄学问题。
 */

export const FONT_STEPS = [16, 18, 20, 22] as const;
export const LINE_STEPS = [1.6, 1.85, 2.05] as const;

export type ReaderPrefs = { font: number; line: number };

const STORAGE_KEY = 'pb.reader.prefs';

export const DEFAULT_PREFS: ReaderPrefs = { font: 18, line: 1.85 };

/** 越界/缺字段一律回默认：一个坏值会让正文变成 2px 或 200px */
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
    };
  } catch {
    // 隐私模式下 localStorage 会抛错
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* 忽略 */
  }
}
