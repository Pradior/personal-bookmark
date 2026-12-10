/**
 * B 站（视频 / 专栏 / 图文动态 / 短链）离线自检
 *   pnpm --filter @pb/core check:bilibili
 */
import { bilibiliAdapter, pickAdapter } from '../src/adapters/index.ts';
import {
  extractBiliCvId,
  extractBiliOpusId,
  extractBiliVideoId,
  parseArticleFromHtml,
  parseOpusFromHtml,
} from '../src/adapters/bilibili.ts';
import { canonicalizeUrl } from '../src/url.ts';

let pass = 0;
let fail = 0;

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

function truthy(label: string, actual: boolean): void {
  if (actual) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}`);
  }
}

console.log('\n[adapter 路由与链接解析]');
{
  eq(
    'BV 视频命中 bilibili',
    pickAdapter(new URL('https://www.bilibili.com/video/BV16F4m1w7xm/?vd_source=abc')).id,
    'bilibili',
  );
  eq('b23.tv 短链命中 bilibili', pickAdapter(new URL('https://b23.tv/abc123')).id, 'bilibili');
  eq('专栏命中 bilibili', pickAdapter(new URL('https://www.bilibili.com/read/cv10000')).id, 'bilibili');
  eq('opus 动态命中 bilibili', pickAdapter(new URL('https://www.bilibili.com/opus/987654321')).id, 'bilibili');

  eq(
    '解析 BV 与分 P',
    extractBiliVideoId(new URL('https://www.bilibili.com/video/BV16F4m1w7xm/?p=2&vd_source=xxx')),
    { bvid: 'BV16F4m1w7xm', page: 2 },
  );
  eq('解析 av 号', extractBiliVideoId(new URL('https://m.bilibili.com/video/av170001')), {
    aid: '170001',
    page: 1,
  });
  eq('解析专栏 cv 号', extractBiliCvId(new URL('https://www.bilibili.com/read/cv10000/')), '10000');
  eq('解析移动专栏 id', extractBiliCvId(new URL('https://www.bilibili.com/read/mobile?id=10000')), '10000');
  eq('解析 opus id', extractBiliOpusId(new URL('https://www.bilibili.com/opus/987654321')), '987654321');
}

console.log('\n[URL 规范化去重]');
{
  const a = canonicalizeUrl(
    'https://www.bilibili.com/video/BV16F4m1w7xm/?vd_source=14dc62cbe2cef94c3f189509f6b4bb09&spm_id_from=333.1007',
  );
  const b = canonicalizeUrl('https://www.bilibili.com/video/BV16F4m1w7xm');
  eq('去掉 vd_source/spm_id_from 后一致', a?.canonicalUrl, b?.canonicalUrl);
  const p2 = canonicalizeUrl('https://www.bilibili.com/video/BV16F4m1w7xm/?p=2&vd_source=xxx');
  eq('保留分 P 参数', p2?.canonicalUrl, 'https://www.bilibili.com/video/BV16F4m1w7xm?p=2');
  const p1 = canonicalizeUrl('https://www.bilibili.com/video/BV16F4m1w7xm/?p=1&vd_source=xxx');
  eq('p=1 归一到无参数', p1?.canonicalUrl, 'https://www.bilibili.com/video/BV16F4m1w7xm');
}

console.log('\n[视频 HTML __INITIAL_STATE__ 离线解析]');
{
  const html = `<!doctype html><html><body><script>window.__INITIAL_STATE__=${JSON.stringify({
    videoData: {
      bvid: 'BV16F4m1w7xm',
      aid: 123456,
      cid: 1521124698,
      title: '《SWITCH自制移植教程》',
      desc: '工具放评论区\n第二行简介',
      pic: 'http://i0.hdslb.com/bfs/archive/cover.jpg',
      pubdate: 1714145661,
      duration: 641,
      tname: '单机游戏',
      owner: { name: 'Zarathusitra' },
      stat: { view: 52000, like: 3200, favorite: 4100 },
      pages: [
        { page: 1, cid: 1521124698, part: '环境准备', duration: 300 },
        { page: 2, cid: 1521124699, part: '打包运行', duration: 341 },
      ],
    },
  })};</script></body></html>`;

  const r = await bilibiliAdapter.capture({
    url: new URL('https://www.bilibili.com/video/BV16F4m1w7xm/?p=2'),
    html,
  });

  if (!r) {
    console.log('  FAIL 应能从 __INITIAL_STATE__ 解析出视频');
    fail += 1;
  } else {
    eq('标题包含分 P 后缀', r.title, '《SWITCH自制移植教程》（P2：打包运行）');
    eq('作者是 UP 主', r.author, 'Zarathusitra');
    eq('站名是 B站', r.siteName, 'B站');
    truthy('封面保留协议', Boolean(r.coverUrl?.includes('hdslb.com')));
    truthy('正文含简介与分 P 目录', r.contentHtml.includes('工具放评论区') && r.contentHtml.includes('打包运行'));
    eq('选中第 2 P 的 cid', r.meta.cid, 1521124699);
  }
}

console.log('\n[专栏 HTML 离线解析]');
{
  const cvHtml = `<!doctype html><html><head><title>测试专栏 - 哔哩哔哩</title></head><body>
    <h1 class="title">测试 B 站专栏标题</h1>
    <div id="read-article-holder">
      <p>这是第一段专栏正文，用来验证图片和文字抽取是否正确无误。</p>
      <figure><img data-src="//i0.hdslb.com/bfs/article/img1.jpg" /></figure>
      <p>这是第二段正文内容。</p>
    </div>
  </body></html>`;

  const r = parseArticleFromHtml(
    cvHtml,
    { title: '测试 B 站专栏标题', author_name: '某UP主', banner_url: '//i0.hdslb.com/bfs/article/banner.jpg' },
    { url: new URL('https://www.bilibili.com/read/cv10000') },
    'https://www.bilibili.com/read/cv10000',
  );

  if (!r) {
    console.log('  FAIL 专栏应能解析');
    fail += 1;
  } else {
    eq('类型是 article', r.type, 'article');
    eq('站名是 B站专栏', r.siteName, 'B站专栏');
    eq('抓到 1 张正文图', r.images.length, 1);
    truthy('图片补全了 https 协议', Boolean(r.images[0]?.url.startsWith('https://i0.hdslb.com/')));
    eq('图片带 B 站 referer', r.images[0]?.referer, 'https://www.bilibili.com/');
    truthy('封面补全了 https', Boolean(r.coverUrl?.startsWith('https://i0.hdslb.com/')));
  }
}

console.log('\n[新版 opus 图文离线解析]');
{
  const opusHtml = `<!doctype html><html><body><script>window.__INITIAL_STATE__=${JSON.stringify({
    detail: {
      modules: [
        { module_author: { name: '图文作者', pub_ts: 1714145661 } },
        { module_title: { text: 'B站新版图文标题' } },
        {
          module_content: {
            paragraphs: [
              { para_type: 1, text: { nodes: [{ word: { words: '这是一段来自 opus 模块的图文内容。' } }] } },
              { para_type: 2, pic: { pics: [{ url: '//i0.hdslb.com/bfs/new_dyn/pic1.png', width: 1080, height: 720 }] } },
            ],
          },
        },
      ],
    },
  })};</script></body></html>`;

  const r = parseOpusFromHtml(
    opusHtml,
    { url: new URL('https://www.bilibili.com/opus/987654321') },
    'https://www.bilibili.com/opus/987654321',
  );

  if (!r) {
    console.log('  FAIL opus 应能解析');
    fail += 1;
  } else {
    eq('标题准确', r.title, 'B站新版图文标题');
    eq('作者准确', r.author, '图文作者');
    eq('抓到 1 张配图', r.images.length, 1);
    truthy('正文含文字和图片占位符', r.contentHtml.includes('opus 模块') && r.contentHtml.includes('data-pb-img="opus-1"'));
  }
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
