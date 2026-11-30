/**
 * 手机快捷指令的输入判定（纯函数）
 *
 * 快捷指令只会把剪贴板/分享内容原样发过来。这里决定它到底是什么：
 *   - 带链接 → 存成文章
 *   - 不带链接 → 存成速记
 *
 * 这样同一个快捷指令既能存公众号文章，也能存随手想到的一句话 ——
 * 用户不需要记"我现在该用哪个按钮"。
 */
import { extractFirstUrl } from './url';

export type QuickInput =
  | { kind: 'link'; url: string; rest: string }
  | { kind: 'note'; text: string }
  | { kind: 'empty' };

/** 分享文案里常见的"多余"片段：这些不该被当成速记正文 */
const NOISE = [
  /^https?:\/\/\S+$/i,
  /^复制(此)?链接.*$/i,
  /^打开.*查看.*$/i,
  /^—{2,}$/,
  /^={2,}$/,
  /^【.*】$/, // 有些分享模板会把来源放括号里
  // 只剩标点/括号：把链接从 "（https://…）" 里摘掉之后剩下的那层壳
  /^[\s（）()《》〈〉【】[\]]+$/,
  /^[\s·、,，.。!！?？:：;；'"“”‘’—\-~]+$/,
];

/** 各平台分享模板里固定出现的片段：含这些就整行当噪声 */
const TEMPLATE_HINTS = [
  '复制打开抖音',
  '打开抖音',
  '复制本条信息',
  '复制此链接',
  '复制链接',
  '打开小红书',
  '打开微信',
  '长按复制',
  '点击链接查看',
  '查看完整内容',
];

function looksLikeNoise(line: string): boolean {
  if (TEMPLATE_HINTS.some((hint) => line.includes(hint))) return true;
  return NOISE.some((re) => re.test(line));
}

/**
 * 判定输入内容。
 *
 * 链接的判定用 core 里已有的 extractFirstUrl —— 它已经处理了
 * "标题 + 链接 + 一堆分享文案"这种真实粘贴场景，这里不重复造。
 */
export function detectQuickInput(raw: string): QuickInput {
  const text = (raw ?? '').replace(/\u00a0/g, ' ').trim();
  if (!text) return { kind: 'empty' };

  const url = extractFirstUrl(text);
  if (url) {
    // 把链接从原文里摘掉，剩下的当补充说明。
    // 注意：不能整行丢掉 —— "看看这个 https://… 很有意思" 这种单行内嵌，
    // 整行丢就把用户的评语一起丢了。
    const rest = text
      .split('\n')
      // 摘掉链接后把产生的连续空格收成一个，避免 "看看这个   很有意思"
      .map((line) => line.split(url).join(' ').replace(/\s+/g, ' ').trim())
      .filter((line) => line.length > 0)
      .filter((line) => !looksLikeNoise(line))
      .join('\n')
      .trim();

    return { kind: 'link', url, rest };
  }

  // 没有链接：把明显的分享模板噪声去掉，剩下的才是用户真正想存的话
  const kept = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !looksLikeNoise(line))
    .join('\n')
    .trim();

  if (!kept) return { kind: 'empty' };
  return { kind: 'note', text: kept };
}
