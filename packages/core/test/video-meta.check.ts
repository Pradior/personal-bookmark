/**
 * 小红书视频提取的自检（增强版）
 *   node node_modules/tsx/dist/cli.mjs packages/core/test/video-meta.check.ts
 *
 * 这版要覆盖的正是线上踩到的坑：
 *   - 地址在新版结构 `video.media.stream.h264[0].masterUrl` 里
 *   - firstNoteId 指向别的笔记（推荐流页面有多个）
 *   - 有视频但地址全没解析出来 → 要能判断"有视频"，好给用户提示
 */
import {
  douyinVideoFromHtml,
  extractInitialState,
  extractXhsVideo,
  videoFromHtml,
  videoUrlFromNote,
  xhsStateHasVideo,
  xhsVideoFromState,
} from '../src/videoMeta.ts';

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

function xhsHtml(state: Record<string, unknown>): string {
  return `<!doctype html><html><body>
<script>window.__INITIAL_STATE__=${JSON.stringify(state)}</script>
<script>window.__OTHER__={"a":1}</script>
</body></html>`;
}

const noteId = '66aa0000000000001c0045d0';

function stateWith(note: Record<string, unknown>, id = noteId) {
  return {
    note: {
      firstNoteId: id,
      noteDetailMap: { [id]: { note } },
    },
  };
}

console.log('\n[旧结构：originVideoKey]');
{
  const state = stateWith({
    title: '旧结构',
    desc: '文案',
    imageList: [{ urlDefault: 'https://sns-img-bd.xhscdn.com/cover.jpg' }],
    video: { consumer: { originVideoKey: 'abc\\u002Fdef\\u002Fclip.mp4' } },
  });
  const meta = extractXhsVideo(xhsHtml(state));
  eq('CDN 拼接', meta?.videoUrl, 'https://sns-video-bd.xhscdn.com/abc/def/clip.mp4');
  eq('封面', meta?.coverUrl, 'https://sns-img-bd.xhscdn.com/cover.jpg');
  eq('标题', meta?.title, '旧结构');
}

console.log('\n[新结构：media.stream.h264[].masterUrl]');
{
  const state = stateWith({
    title: '新结构',
    desc: '',
    video: {
      media: {
        stream: {
          h264: [
            {
              masterUrl: 'https://sns-video-bd.xhscdn.com/stream/1/110/259/01e.mp4',
              backupUrls: ['https://sns-video-bd.xhscdn.com/backup.mp4'],
              duration: 65,
            },
          ],
        },
      },
    },
  });
  const meta = extractXhsVideo(xhsHtml(state));
  eq(
    '取 masterUrl',
    meta?.videoUrl,
    'https://sns-video-bd.xhscdn.com/stream/1/110/259/01e.mp4',
  );
}

console.log('\n[只有 cover 字段不能被误判成视频]');
{
  const note = {
    title: '只有封面',
    video: { image: { firstFrameUrl: 'https://sns-img-bd.xhscdn.com/f.jpg' } },
  };
  eq('不返回视频', videoUrlFromNote(note), null);
  ok('但能判断"有 video 对象"', xhsStateHasVideo(stateWith(note)));
}

console.log('\n[firstNoteId 指向别的笔记]');
{
  const state = {
    note: {
      firstNoteId: 'other-id',
      noteDetailMap: {
        'other-id': { note: { title: '推荐流里另一条', imageList: [] } },
        [noteId]: {
          note: {
            title: '真正要的这条',
            video: { consumer: { originVideoKey: 'right.mp4' } },
          },
        },
      },
    },
  };
  eq(
    '按 URL 里的 id 找到',
    xhsVideoFromState(state, noteId)?.videoUrl,
    'https://sns-video-bd.xhscdn.com/right.mp4',
  );
  eq(
    '没给 id 时也能找到（跳过没视频的）',
    xhsVideoFromState(state)?.videoUrl,
    'https://sns-video-bd.xhscdn.com/right.mp4',
  );
}

console.log('\n[DOM 兜底]');
{
  eq(
    'og:video',
    videoFromHtml('<meta property="og:video" content="https://sns-video-bd.xhscdn.com/a.mp4">'),
    'https://sns-video-bd.xhscdn.com/a.mp4',
  );
  eq(
    'video 标签',
    videoFromHtml('<video src="https://sns-video-bd.xhscdn.com/b.mp4" controls></video>'),
    'https://sns-video-bd.xhscdn.com/b.mp4',
  );
  eq('封面图不算', videoFromHtml('<img src="https://sns-img-bd.xhscdn.com/c.jpg">'), null);
}

console.log('\n[容错]');
{
  const tricky = `<script>window.__INITIAL_STATE__={"a":"}"}</script><script>var x=1;</script>`;
  eq('字符串里的括号不搞乱', extractInitialState(tricky), { a: '}' });
  eq('没有标记', extractInitialState('<html></html>'), null);
  eq('空 state', xhsVideoFromState(null), null);
  eq('缺 firstNoteId 也没崩', xhsVideoFromState({ note: {} }), null);
  ok(
    '裸 undefined 能解析',
    extractInitialState('<script>window.__INITIAL_STATE__={"a":undefined,"b":1}</script>') !== null,
  );
}

console.log('\n[抖音 HTML 兜底]');
{
  const html = `<html><script>{"desc":"抖音标题","playAddr":"https:\\u002F\\u002Fv3.douyinvod.com\\u002Fa.mp4","cover":"https:\\u002F\\u002Fp3.douyinpic.com\\u002Fc.jpg"}</script></html>`;
  const meta = douyinVideoFromHtml(html);
  ok('能取到', meta !== null);
  ok('地址还原', Boolean(meta?.videoUrl.startsWith('https://v3.douyinvod.com/')), meta?.videoUrl);
  eq('没有视频', douyinVideoFromHtml('<html>纯文字</html>'), null);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
