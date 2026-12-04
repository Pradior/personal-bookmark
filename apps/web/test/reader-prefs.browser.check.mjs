/**
 * 用真 Chrome 端到端验证修法：srcdoc 稳定 + 偏好内联
 *
 * 这个自检直接跑 buildDoc 的真实输出，不需要起 Next。
 */
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';

const EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const src = readFileSync(
  'C:/Users/ZHF/Documents/deepseek-harness/default-workspace/personal-bookmark/apps/web/components/ReaderFrame.tsx',
  'utf8',
);

// 从源码里把 buildDoc 的函数体抠出来（它不含任何 import，可直接 eval）
// 注意：要先把 TS 的类型标注去掉，new Function 只吃 JS
const start = src.indexOf('function buildDoc(html: string, prefs: DocPrefs): string {');
const end = src.indexOf('\n}', src.indexOf('</html>', start));
const fn = src
  .slice(start, end + 2)
  .replace('function buildDoc(html: string, prefs: DocPrefs): string {', 'function buildDoc(html, prefs) {');

const buildDoc = new Function(`${fn}; return buildDoc;`)();

const browser = await chromium.launch({ executablePath: EXE, headless: true });
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');

let pass = 0;
let fail = 0;
const t = (ok, label, extra) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + label + (extra ? `  ${extra}` : ''));
  ok ? pass++ : fail++;
};

/** 把 doc 塞进 iframe，返回 body 的计算样式 */
async function measure(prefs) {
  const doc = buildDoc('<p>测试正文</p>', prefs);
  return page.evaluate(async (d) => {
    let f = document.getElementById('probe');
    if (!f) {
      f = document.createElement('iframe');
      f.id = 'probe';
      f.sandbox = 'allow-same-origin';
      document.body.appendChild(f);
    }
    f.srcdoc = d;
    await new Promise((r) => setTimeout(r, 250));
    const cs = getComputedStyle(f.contentDocument.body);
    return `${cs.fontSize} | ${cs.textAlign} | ${cs.fontFamily.split(',')[0]}`;
  }, doc);
}

const base = { fontSize: 18, lineHeight: 1.85, align: 'left', fontFamily: 'system-ui' };

const r1 = await measure(base);
t(r1.startsWith('18px'), '默认 18px', r1);

const r2 = await measure({ ...base, fontSize: 26 });
t(r2.startsWith('26px'), '改字号生效（无需事后改变量）', r2);

const r3 = await measure({ ...base, align: 'justify' });
t(r3.includes('justify'), '改对齐生效', r3);

const r4 = await measure({ ...base, fontFamily: 'Georgia, serif' });
t(r4.toLowerCase().includes('georgia'), '改字体生效', r4);

// 关键回归：连续重设同一个 doc，样式不能丢
const r5 = await page.evaluate(async (d) => {
  const f = document.getElementById('probe');
  f.srcdoc = d;
  await new Promise((r) => setTimeout(r, 150));
  f.srcdoc = d; // 模拟 React 重渲染重设
  await new Promise((r) => setTimeout(r, 250));
  return getComputedStyle(f.contentDocument.body).fontSize;
}, buildDoc('<p>x</p>', { ...base, fontSize: 24 }));
t(r5 === '24px', 'srcdoc 重设后样式仍在（旧版会丢）', r5);

console.log(`\n结果：${pass} 通过，${fail} 失败`);
await browser.close();
process.exit(fail ? 1 : 0);
