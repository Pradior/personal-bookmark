/**
 * 相对时间（列表、回收站、版本历史共用）
 *
 * 之前 NotesWorkspace / NoteTrashList / noteRevisions 各写了一份，
 * 阈值和文案还不完全一样 —— 同一个「刚刚」在三处显示不同，很容易被当成 bug。
 */
export function relativeTime(iso: string | Date, now: Date = new Date()): string {
  const date = typeof iso === "string" ? new Date(iso) : iso;
  const diff = now.getTime() - date.getTime();

  const min = Math.round(diff / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;

  const hour = Math.round(min / 60);
  if (hour < 24) return `${hour} 小时前`;

  const day = Math.round(hour / 24);
  if (day < 30) return `${day} 天前`;

  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}
