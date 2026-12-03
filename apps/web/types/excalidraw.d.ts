/**
 * Excalidraw 的 CSS 子路径没有类型声明，这里补一个。
 *
 * 为什么 CSS 放在组件里引而不是 layout：Excalidraw 只在 /canvas/[id] 用，
 * 放 layout 会让所有页面都加载它那几百 KB 样式。
 */
declare module '@excalidraw/excalidraw/index.css';