/**
 * T1.3 扩展：抖音解析自检
 *
 *   pnpm --filter @pb/core check:douyin
 *
 * 抖音服务端同样有反爬，真实抓取不能当回归测试，所以用自造夹具。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { douyinAdapter, __internal } from '../src/adapters/douyin.ts';
import { pickAdapter } from '../src/adapters/index.ts';
import { sanitizeContent } from '../src/sanitize.ts';

const here = dirname(fileURLToPath(import.meta.url));
const videoHtml = readFileSync(join(here, 'fixtures/douyin-video.html'), 'utf8');
const metaHtml = readFileSync(join(here, 'fixtures/douyin-meta.html'), 'utf8');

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

console.log('\n[adapter 路由]');
eq('短链命中 douyin', pickAdapter(new URL('https://v.douyin.com/abc123/')).id, 'douyin');
eq('video 页命中 douyin', pickAdapter(new URL('https://www.douyin.com/video/7300')).id, 'douyin');
eq('iesdouyin 命中 douyin', pickAdapter(new URL('https://www.iesdouyin.com/share/1')).id, 'douyin');
eq('公众号不误判', pickAdapter(new URL('https://mp.weixin.qq.com/s/x')).id, 'wechat');
eq('小红书不误判', pickAdapter(new URL('https://www.xiaohongshu.com/explore/1')).id, 'xhs');

console.log('\n[封面挑选：优先原尺寸]');
eq(
  'cover_original_scale 优先于 cover',
  __internal.pickCover({
    cover: { url_list: ['//a/small.jpeg'] },
    cover_original_scale: { url_list: ['//a/big.jpeg'] },
  }),
  'https://a/big.jpeg',
);
eq('协议相对地址补成 https', __internal.pickCover({ cover: { url_list: ['//x/y.jpg'] } }), 'https://x/y.jpg');
eq('没有封面时返回 undefined', __internal.pickCover({}), undefined);

console.log('\n[解析：_ROUTER_DATA 完整路径]');
const video = await douyinAdapter.capture({
  url: new URL('https://www.douyin.com/video/7300000000000000000'),
  html: videoHtml,
});
if (!video) {
  console.log('  FAIL 解析返回 null');
  process.exit(1);
}
eq('type', video.type, 'video');
eq('source', video.source, 'douyin');
eq('标题取文案第一行', video.title, '第一行文案就是标题');
eq('作者', video.author, '测试博主');
eq('siteName', video.siteName, '抖音');
eq('走的是 router_data 路径', video.meta.via, 'router_data');
eq('时长（秒）', video.meta.durationSec, 15);
eq('封面用原尺寸', video.coverUrl, 'https://p3-sign.douyinpic.com/big.jpeg');
eq('图片数量', video.images.length, 1);
eq('发布时间年份', video.publishedAt?.getUTCFullYear(), 2024);
truthy('正文含 h1 标题', video.contentHtml.includes('<h1>'));
truthy('正文含占位图', video.contentHtml.includes('data-pb-img="img-1"'));
truthy('正文含原站链接', video.contentHtml.includes('在原站打开这条视频'));
eq('视频直链已带出', video.video?.url, 'https://v3-web.douyinvod.com/play/video/tos/cn/abc.mp4');
truthy('没有"未归档"警告了', !video.warnings.some((w) => w.includes('视频本体未归档')));
truthy('多行文案拆成了多段', (video.contentHtml.match(/<p>/g) ?? []).length >= 2);

console.log('\n[无水印替换]');
eq('playwm → play', __internal.dewatermark('https://x/playwm/video/a.mp4'), 'https://x/play/video/a.mp4');
eq('不误伤别的路径', __internal.dewatermark('https://x/play/video/a.mp4'), 'https://x/play/video/a.mp4');

console.log('\n[从链接取 aweme id]');
eq('video 页', __internal.awemeIdFromUrl('https://www.douyin.com/video/7300000000000000001'), '7300000000000000001');
eq('note 页', __internal.awemeIdFromUrl('https://www.douyin.com/note/7300000000000000002'), '7300000000000000002');
eq('modal_id', __internal.awemeIdFromUrl('https://www.douyin.com/?modal_id=7300000000000000003'), '7300000000000000003');
eq('短链取不到', __internal.awemeIdFromUrl('https://v.douyin.com/abc/'), null);

console.log('\n[降级：只有 meta]');
const meta = await douyinAdapter.capture({
  url: new URL('https://v.douyin.com/xyz/'),
  html: metaHtml,
});
if (!meta) {
  console.log('  FAIL meta 降级返回 null');
  process.exit(1);
}
eq('标题来自 og:title', meta.title, '只有 meta 的抖音视频');
eq('走的是 meta 路径', meta.meta.via, 'meta');
eq('封面协议被补全', meta.coverUrl, 'https://p3-sign.douyinpic.com/meta-cover.jpeg');
truthy('有降级提示', meta.warnings.some((w) => w.includes('meta')));

console.log('\n[降级：什么都没有 → null]');
const empty = await douyinAdapter.capture({
  url: new URL('https://v.douyin.com/none/'),
  html: '<html><body><div>空白</div></body></html>',
});
eq('返回 null 交给 generic', empty, null);

console.log('\n[浏览器拦截注入：PB_DOUYIN_DETAIL + H.264 优先 + 备用节点]');
const detailPayload = {
  aweme_detail: {
    aweme_id: '7692021992307903782',
    desc: '浏览器拦截到的标题\n第二行补充说明',
    create_time: 1790940087,
    author: { nickname: '实测作者' },
    video: {
      duration: 278834,
      origin_cover: {
        url_list: ['https://p9.douyinpic.com/a.heic', 'https://p9.douyinpic.com/a.jpeg'],
      },
      bit_rate: [
        {
          is_h265: 1,
          gear_name: 'adapt_lowest_4_1',
          play_addr: { url_list: ['https://v11.douyinvod.com/h265-4k.mp4'] },
        },
        {
          is_h265: 0,
          gear_name: 'normal_1080_0',
          play_addr: {
            url_list: [
              'https://v11.douyinvod.com/h264-1080.mp4',
              'https://v95.douyinvod.com/h264-1080-bak.mp4',
            ],
          },
        },
      ],
    },
  },
};
const injectedHtml =
  `<html><body><div>开启读屏标签 精选 推荐</div>` +
  `<script id="PB_DOUYIN_DETAIL" type="application/json">${JSON.stringify(detailPayload)}</script></body></html>`;
const fromDetail = await douyinAdapter.capture({
  url: new URL('https://www.douyin.com/video/7692021992307903782'),
  html: injectedHtml,
});
if (!fromDetail) {
  console.log('  FAIL PB_DOUYIN_DETAIL 解析返回 null');
  process.exit(1);
}
eq('via=browser_detail', fromDetail.meta.via, 'browser_detail');
eq('标题来自 detail', fromDetail.title, '浏览器拦截到的标题');
eq('作者来自 detail', fromDetail.author, '实测作者');
eq('封面跳过 heic 选 jpeg', fromDetail.coverUrl, 'https://p9.douyinpic.com/a.jpeg');
eq('优先选 H.264 而非 H.265', fromDetail.video?.url, 'https://v11.douyinvod.com/h264-1080.mp4');
eq('带出备用直链', fromDetail.video?.fallbackUrls?.[0], 'https://v95.douyinvod.com/h264-1080-bak.mp4');

console.log('\n[抖音图文笔记：images[] → type=image]');
const noteHtml =
  `<html><body><script id="PB_DOUYIN_DETAIL" type="application/json">` +
  JSON.stringify({
    aweme_detail: {
      aweme_id: '7692021992307909999',
      aweme_type: 68,
      desc: '一条抖音图文笔记，分享几张图',
      author: { nickname: '图文作者' },
      images: [
        { url_list: ['https://p3.douyinpic.com/slide1.jpeg'] },
        { url_list: ['https://p3.douyinpic.com/slide2.jpeg'] },
      ],
    },
  }) +
  `</script></body></html>`;
const photoNote = await douyinAdapter.capture({
  url: new URL('https://www.douyin.com/note/7692021992307909999'),
  html: noteHtml,
});
if (!photoNote) {
  console.log('  FAIL 图文笔记解析返回 null');
  process.exit(1);
}
eq('图文笔记 type=image', photoNote.type, 'image');
eq('图文笔记 2 张图', photoNote.images.length, 2);
eq('图文笔记无 video 字段', photoNote.video, undefined);
eq('图文笔记无缺视频警告', photoNote.warnings.length, 0);

console.log('\n[抖音 SPA 空壳/验证页：不落进 generic 存一堆无关缩略图]');
let blockedCaught = false;
try {
  await douyinAdapter.capture({
    url: new URL('https://www.douyin.com/video/7692021992307903782'),
    html: '<html><body><div>开启读屏标签 精选 推荐 AI抖音 关注</div></body></html>',
  });
} catch (err) {
  blockedCaught = (err as { kind?: string })?.kind === 'blocked';
}
truthy('SPA 空壳抛 blocked 阻止 generic 误抓', blockedCaught);

console.log('\n[无文案视频：不显示无标题，自动回退页面标题/作者]');
const emptyDescHtml =
  `<html><head><title>evelyn在抖音记录美好生活20261118 - 抖音</title></head><body>` +
  `<script id="PB_DOUYIN_DETAIL" type="application/json">` +
  JSON.stringify({
    aweme_detail: {
      aweme_id: '7709523779763985787',
      desc: '',
      caption: '',
      author: { nickname: 'evelyn' },
      video_tag: [{ tag_name: '随拍' }, { tag_name: '生活记录' }],
      video: {
        cover: { url_list: ['https://p3.douyinpic.com/c.jpeg'] },
        play_addr: { url_list: ['https://v11.douyinvod.com/v.mp4'] },
      },
    },
  }) +
  `</script></body></html>`;
const noDescItem = await douyinAdapter.capture({
  url: new URL('https://www.douyin.com/video/7709523779763985787'),
  html: emptyDescHtml,
});
if (!noDescItem) {
  console.log('  FAIL 无文案视频解析返回 null');
  process.exit(1);
}
eq('回退页面标题（去站名后缀）', noDescItem.title, 'evelyn在抖音记录美好生活20261118');
truthy('正文含标签兜底', noDescItem.contentHtml.includes('#随拍 #生活记录'));

const captionOnlyHtml =
  `<html><head><title>抖音-记录美好生活</title></head><body>` +
  `<script id="PB_DOUYIN_DETAIL" type="application/json">` +
  JSON.stringify({
    aweme_detail: {
      aweme_id: '7709523779763985788',
      desc: '',
      caption: '写在 caption 里的文案',
      author: { nickname: '小张' },
      video: {
        cover: { url_list: ['https://p3.douyinpic.com/c2.jpeg'] },
        play_addr: { url_list: ['https://v11.douyinvod.com/v2.mp4'] },
      },
    },
  }) +
  `</script></body></html>`;
const capItem = await douyinAdapter.capture({
  url: new URL('https://www.douyin.com/video/7709523779763985788'),
  html: captionOnlyHtml,
});
eq('desc 为空时读 caption', capItem?.title, '写在 caption 里的文案');

console.log('\n[清洗]');
const map: Record<string, { assetId: string; sourceAvailable: boolean }> = {};
for (const img of video.images) map[img.key] = { assetId: `a-${img.key}`, sourceAvailable: true };
const cleaned = sanitizeContent(video.contentHtml, map);
eq('无残留占位符', (cleaned.match(/data-pb-img/g) ?? []).length, 0);
truthy('img 指向本地', cleaned.includes('/api/v1/assets/a-img-1'));
truthy('原站链接带 rel', cleaned.includes('rel="noopener noreferrer nofollow"'));

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
