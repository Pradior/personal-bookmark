/**
 * 代码块增强器自检（jsdom）
 *   pnpm --filter @pb/web check:code-block
 */
import { JSDOM } from 'jsdom';
import {
  detectCodeLanguage,
  enhanceCodeBlocksInContainer,
  extractCleanCodeText,
} from '../lib/codeBlockEnhance';

let pass = 0;
let fail = 0;

function ok(label: string, cond: boolean, detail?: unknown) {
  if (cond) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

function makeDom(html: string) {
  const dom = new JSDOM(`<!doctype html><html><body><div id="root">${html}</div></body></html>`);
  const doc = dom.window.document;
  const root = doc.getElementById('root') as HTMLElement;
  return { doc, root };
}

console.log('\n[CSDN 代码块清洗与语言识别]');
{
  const { doc, root } = makeDom(`
    <p>第 1 步</p>
    <pre>
      <code class="prism language-powershell">$TARGET_DRIVE = 'E'      # 你的目标盘符
$TARGET_DIR   = 'DshData' # 目标目录名</code>
      <ul class="pre-numbering"><li>1</li><li>2</li></ul>
      <div class="hljs-button" data-title="登录复制">登录复制</div>
    </pre>
  `);
  const pre = root.querySelector('pre') as HTMLElement;
  const text = extractCleanCodeText(pre);
  ok('剔除了行号和登录复制按钮', !text.includes('登录复制') && !text.startsWith('1'), text);
  ok('完整保留原始缩进与注释对齐', text.includes("$TARGET_DRIVE = 'E'      # 你的目标盘符"), text);
  ok('识别为 PowerShell', detectCodeLanguage(pre, text) === 'PowerShell', detectCodeLanguage(pre, text));

  const count = enhanceCodeBlocksInContainer(doc, root);
  ok('增强了 1 个代码块', count === 1, count);
  ok('生成了顶栏与复制按钮', root.querySelector('.pb-code-copy')?.textContent === '复制代码');
  ok('生成了 2 行行号', root.querySelector('.pb-code-lines')?.textContent === '1\n2');
  ok('幂等：重复调用不会二次嵌套', enhanceCodeBlocksInContainer(doc, root) === 0);
}

console.log('\n[无类名代码块启发式语言识别]');
{
  const { root } = makeDom(`<pre><code>cd E:\\AI\\test002\npowershell -ExecutionPolicy Bypass -File .\\01_copy.ps1</code></pre>`);
  const pre = root.querySelector('pre') as HTMLElement;
  const text = extractCleanCodeText(pre);
  ok('识别 powershell 命令', detectCodeLanguage(pre, text) === 'PowerShell', detectCodeLanguage(pre, text));
}

console.log('\n[ol/li 拆行代码块还原换行]');
{
  const { doc, root } = makeDom(`
    <pre><code><ol><li>const a = 1;</li><li>  const b = 2;</li></ol></code></pre>
  `);
  const pre = root.querySelector('pre') as HTMLElement;
  const text = extractCleanCodeText(pre);
  ok('还原为两行且保留缩进', text === 'const a = 1;\n  const b = 2;', text);
  enhanceCodeBlocksInContainer(doc, root);
  ok('DOM 中也已标准化', (root.querySelector('pre code')?.textContent ?? '') === 'const a = 1;\n  const b = 2;');
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
