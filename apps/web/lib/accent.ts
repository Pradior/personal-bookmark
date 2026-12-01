/**
 * 强调色（accent）调色板
 *
 * 为什么单独一份：颜色值同时被三处用到 —— CSS 变量、颜色选择器的色块、
 * 以及"自检里检查每个 id 都有对应 CSS"的守卫。散落三处必然漂移。
 *
 * 命名用材质/语境，不用"红黄蓝"：这样在界面里显示"石墨绿 / 靛蓝 / 琥珀"
 * 比"green / blue / orange"更有辨识度，也和这个产品的气质一致。
 */

export type AccentId =
  | 'teal'
  | 'indigo'
  | 'sky'
  | 'violet'
  | 'rose'
  | 'amber'
  | 'olive'
  | 'graphite';

export type Accent = {
  id: AccentId;
  name: string;
  /** 色块用的颜色（取浅色主题下的 accent 值） */
  hex: string;
  /** 一句话说明，显示在色块下方或 title 里 */
  hint: string;
};

/**
 * 默认值放在第一位。顺序即界面上的显示顺序：
 * 越靠前越"安静"，越靠后越"跳"。
 */
export const ACCENTS: Accent[] = [
  { id: 'teal', name: '石墨绿', hex: '#0f766e', hint: '默认，偏理性，长时间看不累' },
  { id: 'indigo', name: '靛蓝', hex: '#4f46e5', hint: '技术感强' },
  { id: 'sky', name: '湖蓝', hex: '#0369a1', hint: '清爽，接近系统蓝' },
  { id: 'violet', name: '紫罗兰', hex: '#7c3aed', hint: '偏设计/创意' },
  { id: 'rose', name: '玫红', hex: '#be123c', hint: '有存在感，适合强调收藏' },
  { id: 'amber', name: '琥珀', hex: '#b45309', hint: '暖色，和护眼主题很搭' },
  { id: 'olive', name: '橄榄', hex: '#4d7c0f', hint: '自然、低饱和' },
  { id: 'graphite', name: '石墨', hex: '#3f3d39', hint: '几乎无色，最安静' },
];

export const DEFAULT_ACCENT: AccentId = 'teal';

export const ACCENT_STORAGE_KEY = 'pb-accent';

export function isAccentId(value: unknown): value is AccentId {
  return typeof value === 'string' && ACCENTS.some((a) => a.id === value);
}
