/**
 * 画布类的纯规则（模板种子、场景校验）
 *
 * 五种画布其实都是 Excalidraw 场景，差别只在**开局给什么**：
 *   白板 = 空的；流程图 = 三个框加箭头；架构图 = 分层框；
 *   信息图 = 标题 + 数据块；海报 = 一个竖向画框。
 *
 * 为什么要给种子而不是全空：一个空白白板对着发愣，是这类功能最常被弃用的原因。
 */

export type CanvasKind = 'whiteboard' | 'flow' | 'arch' | 'chart' | 'poster';

export const CANVAS_KINDS: { kind: CanvasKind; label: string; icon: string; hint: string }[] = [
  { kind: 'whiteboard', label: '白板', icon: '🎨', hint: '自由画，支持手绘与图形' },
  { kind: 'flow', label: '流程图', icon: '🔀', hint: '三个方框 + 箭头的起点' },
  { kind: 'arch', label: '架构图', icon: '🧩', hint: '分层：接入 / 服务 / 存储' },
  { kind: 'chart', label: '信息图', icon: '🥧', hint: '标题 + 三个数据块' },
  { kind: 'poster', label: '海报', icon: '🖼', hint: '竖版画框，适合导出图片' },
];

export function isCanvasKind(value: string): value is CanvasKind {
  return CANVAS_KINDS.some((k) => k.kind === value);
}

export function canvasLabel(kind: CanvasKind): string {
  return CANVAS_KINDS.find((k) => k.kind === kind)?.label ?? '画布';
}

/* ── Excalidraw 元素 ───────────────────────────────── */

type El = Record<string, unknown>;

let seedCounter = 1;
function rnd(): number {
  // 够随机即可：Excalidraw 只用它来判断"元素是否被改过"
  seedCounter = (seedCounter * 1103515245 + 12345) % 2147483647;
  return Math.abs(seedCounter);
}

/** 造一个最小可用的 Excalidraw 元素（缺字段由 Excalidraw 自己补） */
function el(partial: El): El {
  return {
    id: `seed-${Math.random().toString(36).slice(2, 10)}`,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: rnd(),
    version: 1,
    versionNonce: rnd(),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    ...partial,
  };
}

function rect(x: number, y: number, w: number, h: number, text: string, bg = '#e7f5ff'): El[] {
  const boxId = `seed-${Math.random().toString(36).slice(2, 10)}`;
  const textId = `seed-${Math.random().toString(36).slice(2, 10)}`;
  return [
    el({
      id: boxId,
      type: 'rectangle',
      x,
      y,
      width: w,
      height: h,
      backgroundColor: bg,
      roundness: { type: 3 },
      boundElements: [{ type: 'text', id: textId }],
    }),
    el({
      id: textId,
      type: 'text',
      x: x + 10,
      y: y + h / 2 - 12,
      width: w - 20,
      height: 24,
      text,
      fontSize: 16,
      fontFamily: 1,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: boxId,
      originalText: text,
      autoResize: true,
      lineHeight: 1.25,
    }),
  ];
}

function arrow(x1: number, y1: number, x2: number, y2: number): El {
  return el({
    type: 'arrow',
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
    points: [
      [0, 0],
      [x2 - x1, y2 - y1],
    ],
    endArrowhead: 'arrow',
  });
}

function title(text: string, x = 0, y = -60): El {
  return el({
    type: 'text',
    x,
    y,
    width: text.length * 20,
    height: 36,
    text,
    fontSize: 28,
    fontFamily: 1,
    textAlign: 'left',
    verticalAlign: 'top',
    originalText: text,
    autoResize: true,
    lineHeight: 1.25,
  });
}

/* ── 场景种子 ─────────────────────────────────────── */

export type Scene = { elements: El[]; appState: Record<string, unknown> };

export function seedScene(kind: CanvasKind): Scene {
  const appState = { viewBackgroundColor: '#ffffff', gridSize: null };

  if (kind === 'flow') {
    return {
      elements: [
        title('流程'),
        ...rect(0, 40, 180, 70, '开始', '#d3f9d8'),
        ...rect(240, 40, 180, 70, '处理', '#e7f5ff'),
        ...rect(480, 40, 180, 70, '结束', '#ffe3e3'),
        arrow(180, 75, 240, 75),
        arrow(420, 75, 480, 75),
      ],
      appState,
    };
  }

  if (kind === 'arch') {
    return {
      elements: [
        title('架构'),
        ...rect(0, 0, 660, 60, '接入层：Web / App / 小程序', '#f1f3f5'),
        ...rect(0, 100, 660, 60, '服务层：API / 任务队列', '#e7f5ff'),
        ...rect(0, 200, 660, 60, '存储层：Postgres / 对象存储', '#fff3bf'),
        arrow(330, 60, 330, 100),
        arrow(330, 160, 330, 200),
      ],
      appState,
    };
  }

  if (kind === 'chart') {
    return {
      elements: [
        title('信息图'),
        ...rect(0, 20, 200, 120, '数据一\n42%', '#e7f5ff'),
        ...rect(230, 20, 200, 120, '数据二\n68%', '#d3f9d8'),
        ...rect(460, 20, 200, 120, '数据三\n91%', '#fff3bf'),
      ],
      appState,
    };
  }

  if (kind === 'poster') {
    return {
      elements: [
        el({
          type: 'rectangle',
          x: 0,
          y: 0,
          width: 600,
          height: 900,
          backgroundColor: '#ffffff',
          strokeColor: '#adb5bd',
          roundness: { type: 3 },
        }),
        el({
          type: 'text',
          x: 60,
          y: 80,
          width: 480,
          height: 60,
          text: '标题写在这里',
          fontSize: 40,
          fontFamily: 1,
          textAlign: 'center',
          verticalAlign: 'top',
          originalText: '标题写在这里',
          autoResize: true,
          lineHeight: 1.25,
        }),
        el({
          type: 'text',
          x: 60,
          y: 180,
          width: 480,
          height: 120,
          text: '副标题 / 一句话说明\n\n正文要点…',
          fontSize: 20,
          fontFamily: 1,
          textAlign: 'center',
          verticalAlign: 'top',
          originalText: '副标题 / 一句话说明\n\n正文要点…',
          autoResize: true,
          lineHeight: 1.25,
        }),
      ],
      appState,
    };
  }

  // 白板：空场景
  return { elements: [], appState };
}

/* ── 场景校验 ─────────────────────────────────────── */

/**
 * 校验从客户端传来的场景。
 *
 * 不做深度校验（Excalidraw 自己会 normalize），只挡两种：
 *   - 不是对象 / 没有 elements 数组
 *   - 元素数量离谱（防止一次请求把数据库撑爆）
 */
export function isValidScene(input: unknown): input is Scene {
  if (typeof input !== 'object' || input === null) return false;
  const scene = input as Partial<Scene>;
  if (!Array.isArray(scene.elements)) return false;
  if (scene.elements.length > 5000) return false;
  if (scene.appState !== undefined && typeof scene.appState !== 'object') return false;
  return true;
}

/** 场景里的元素数（列表页显示用） */
export function sceneElementCount(data: unknown): number {
  if (!isValidScene(data)) return 0;
  return data.elements.length;
}

/** 画布名兜底 */
export function safeCanvasName(name: string, fallback = '未命名画布'): string {
  const trimmed = (name ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  return trimmed.length > 0 ? trimmed : fallback;
}
