/** 侧栏计数徽标（Sidebar / NotebookNav / CollectionNav 共用一份） */
export default function Count({ n }: { n: number }) {
  return <span className={`count${n === 0 ? " is-zero" : ""}`}>{n}</span>;
}
