import Link from 'next/link';
import { listCanvases } from '@/lib/canvases';
import { CANVAS_KINDS } from '@/lib/canvasRules';
import NewCanvasButtons from '@/components/canvas/NewCanvasButtons';

export const dynamic = 'force-dynamic';

/**
 * 画布列表
 *
 * 五种画布共用一张表，所以这里按 kind 分组展示，
 * 顶部直接给"新建哪一类"的入口 —— 建完跳进编辑器。
 */
export default async function CanvasListPage() {
  const canvases = await listCanvases().catch(() => []);

  return (
    <div className="canvas-home">
      <div className="canvas-home-head">
        <h1>画布</h1>
        <NewCanvasButtons kinds={CANVAS_KINDS.map((k) => ({ kind: k.kind, label: k.label, icon: k.icon }))} />
      </div>

      {canvases.length === 0 ? (
        <p className="canvas-empty">
          还没有画布。
          <br />
          <span className="subtle">
            白板随便画；流程图/架构图/信息图/海报都给了起步模板，不用从空白开始。
          </span>
        </p>
      ) : (
        <ul className="canvas-list">
          {canvases.map((item) => {
            const meta = CANVAS_KINDS.find((k) => k.kind === item.kind);
            return (
              <li key={item.id}>
                <Link href={`/canvas/${item.id}`} className="canvas-card">
                  <span className="canvas-card-icon">{meta?.icon ?? '🎨'}</span>
                  <strong>{item.name}</strong>
                  <span className="subtle">
                    {meta?.label ?? '画布'} · {item.elementCount} 个元素
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
