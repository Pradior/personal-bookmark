/**
 * 画布规则的自检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/canvas-rules.check.mts
 *
 * 重点：
 *   - 每种画布都要有**能加载的**种子场景（空 elements 会让 Excalidraw 白屏）
 *   - 种子里每个元素必须字段齐全（缺 id 会直接让 Excalidraw 报错）
 *   - 场景校验要挡住畸形数据，别让一次请求把库撑爆
 */
import {
  CANVAS_KINDS,
  canvasLabel,
  isCanvasKind,
  isValidScene,
  safeCanvasName,
  sceneElementCount,
  seedScene,
  type CanvasKind,
} from '../lib/canvasRules';

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail === undefined ? '' : `\n       ${JSON.stringify(detail)}`}`);
  }
}

function eq(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}\n       实际: ${a}\n       期望: ${e}`);
  }
}

console.log('\n[类型定义]');
{
  eq('五种画布', CANVAS_KINDS.length, 5);
  eq(
    'kind 集合',
    CANVAS_KINDS.map((k) => k.kind),
    ['whiteboard', 'flow', 'arch', 'chart', 'poster'],
  );
  ok('每个都有标签和说明', CANVAS_KINDS.every((k) => k.label && k.hint && k.icon));
  ok('isCanvasKind 认白板', isCanvasKind('whiteboard'));
  ok('isCanvasKind 拒绝乱值', !isCanvasKind('gantt'));
  eq('canvasLabel', canvasLabel('flow'), '流程图');
  eq('未知类型兜底', canvasLabel('gantt' as CanvasKind), '画布');
}

console.log('\n[种子场景：都能加载]');
{
  for (const { kind } of CANVAS_KINDS) {
    const scene = seedScene(kind);
    ok(`${kind} 有 elements 数组`, Array.isArray(scene.elements));
    ok(`${kind} 通过 isValidScene`, isValidScene(scene));
    ok(`${kind} 有 appState`, typeof scene.appState === 'object');
  }
}

console.log('\n[种子场景：内容合理]');
{
  // 白板故意为空；其它四种必须给起步内容，否则用户对着白屏发愣
  eq('白板是空的', seedScene('whiteboard').elements.length, 0);
  ok('流程图有框和箭头', seedScene('flow').elements.length >= 5);
  ok('架构图有分层', seedScene('arch').elements.length >= 5);
  ok('信息图有数据块', seedScene('chart').elements.length >= 4);
  ok('海报有画框和标题', seedScene('poster').elements.length >= 2);
}

console.log('\n[种子场景：元素字段齐全]');
{
  const required = ['id', 'type', 'x', 'y', 'width', 'height', 'version', 'versionNonce', 'seed'];
  let missing = 0;
  for (const { kind } of CANVAS_KINDS) {
    for (const element of seedScene(kind).elements) {
      for (const key of required) {
        if ((element as Record<string, unknown>)[key] === undefined) {
          missing += 1;
          console.log(`       ${kind} 的元素缺 ${key}`);
        }
      }
    }
  }
  eq('没有缺字段的元素', missing, 0);

  // id 不能重复，否则 Excalidraw 只会显示一个
  const ids = new Set<string>();
  let dup = 0;
  for (const { kind } of CANVAS_KINDS) {
    for (const element of seedScene(kind).elements) {
      const id = (element as Record<string, unknown>).id as string;
      if (ids.has(id)) dup += 1;
      ids.add(id);
    }
  }
  eq('id 不重复', dup, 0);
}

console.log('\n[场景校验]');
{
  ok('正常场景', isValidScene({ elements: [] }));
  ok('带 appState', isValidScene({ elements: [], appState: { viewBackgroundColor: '#fff' } }));
  ok('不是对象', !isValidScene(null));
  ok('没有 elements', !isValidScene({ appState: {} }));
  ok('elements 不是数组', !isValidScene({ elements: {} }));
  ok('元素过多', !isValidScene({ elements: new Array(5001).fill({}) }));
  ok('appState 类型错', !isValidScene({ elements: [], appState: 'x' }));
  ok('字符串不算场景', !isValidScene('{"elements":[]}'));
}

console.log('\n[元素计数与命名]');
{
  eq('计数', sceneElementCount(seedScene('flow')), seedScene('flow').elements.length);
  eq('畸形数据计数为 0', sceneElementCount({ nope: true }), 0);
  eq('空名字兜底', safeCanvasName('   '), '未命名画布');
  eq('去多余空格', safeCanvasName('  我的   画布  '), '我的 画布');
  ok('超长截断', safeCanvasName('x'.repeat(300)).length <= 120);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
