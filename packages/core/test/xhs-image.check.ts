/**
 * 小红书图片的自检
 *   node node_modules/tsx/dist/cli.mjs packages/core/test/xhs-image.check.ts
 *
 * 覆盖线上踩到的坑：
 *   - 懒加载：src 是占位，真地址在 data-src / srcset
 *   - 选择器改版：旧选择器全落空，但 HTML 里仍有图
 *   - 服务端空壳页里散落的 xhscdn 地址**不能**当正文图
 */
import * as cheerio from 'cheerio';
import { extractFromDom } from '../src/adapters/xhs-dom.ts';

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

const opts = { userAgent: 'UA', referer: 'https://www.xiaohongshu.com/' };

console.log('\n[懒加载：src 是占位，真地址在 data-src]');
{
  const html = `<html><body>
    <div class="note-content">
      <h1 id="detail-title">笔记标题</h1>
      <div id="detail-desc">描述文字</div>
      <div class="slider-container">
        <img src="data:image/gif;base64,R0lGOD" data-src="https://sns-img-bd.xhscdn.com/a.jpg" />
        <img src="data:image/gif;base64,R0lGOD" data-src="https://sns-img-bd.xhscdn.com/b.jpg" />
      </div>
    </div>
  </body></html>`;
  const out = extractFromDom(cheerio.load(html), { ...opts, html });
  eq('抽到 2 张', out?.images.length, 2);
  ok('地址正确', out?.images[0]?.url === 'https://sns-img-bd.xhscdn.com/a.jpg', out?.images[0]);
}

console.log('\n[srcset 兜底]');
{
  const html = `<html><body>
    <div class="note-content">
      <h1 id="detail-title">标题</h1>
      <img srcset="https://sns-img-bd.xhscdn.com/x1.jpg 1x, https://sns-img-bd.xhscdn.com/x2.jpg 2x" />
    </div>
  </body></html>`;
  const out = extractFromDom(cheerio.load(html), { ...opts, html });
  eq('取 srcset 第一个', out?.images[0]?.url, 'https://sns-img-bd.xhscdn.com/x1.jpg');
}

console.log('\n[选择器改版：DOM 有标题但没图 → 从 HTML 捞]');
{
  const html = `<html><body>
    <div class="brand-new-class">
      <h1 id="detail-title">标题还在</h1>
      <img class="totally-new-name" src="https://sns-img-bd.xhscdn.com/y.jpg!nd_dft_wlteh_webp_3" />
    </div>
  </body></html>`;
  const $ = cheerio.load(html);
  const out = extractFromDom($, { ...opts, html });
  eq('兜底捞到 1 张', out?.images.length, 1);
  ok('保留 ! 后缀', out?.images[0]?.url.includes('y.jpg'), out?.images[0]);
}

console.log('\n[服务端空壳：不能把散落地址当正文图]');
{
  // 只有 preload 里的图，没有任何标题/正文 → 不算 DOM 命中
  const html = `<html><head>
    <link rel="preload" as="image" href="https://sns-img-bd.xhscdn.com/preload.jpg" />
  </head><body><div id="root"></div></body></html>`;
  const out = extractFromDom(cheerio.load(html), { ...opts, html });
  eq('返回 null，交给 initial_state / meta', out, null);
}

console.log('\n[静态资源要排除]');
{
  const html = `<html><body>
    <div class="note-content">
      <h1 id="detail-title">标题</h1>
      <img class="new" src="https://fe-static.xhscdn.com/logo.png" />
      <img class="new2" src="https://sns-webpic-qc.xhscdn.com/resource/svg/icon.svg" />
      <img class="new3" src="https://sns-img-bd.xhscdn.com/real.jpg" />
    </div>
  </body></html>`;
  const out = extractFromDom(cheerio.load(html), { ...opts, html });
  eq('只留真实配图', out?.images.map((i) => i.url), ['https://sns-img-bd.xhscdn.com/real.jpg']);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
