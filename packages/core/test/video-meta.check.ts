/**
 * 视频信息提取的自检
 *   node node_modules/tsx/dist/cli.mjs packages/core/test/video-meta.check.ts
 *
 * __INITIAL_STATE__ 的解析最容易出的两种错：
 *   1. 用正则贪婪匹配到最后一个 } —— 后面的脚本会把 JSON 撑坏
 *   2. 忘了 state 里有裸 `undefined`，JSON.parse 直接抛
 */
import {
  douyinVideoFromHtml,
  extractInitialState,
  extractXhsVideo,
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

/** 造一段小红书页面（含 state 之后的其它脚本，模拟真实页面） */
function xhsHtml(state: Record<string, unknown>): string {
  return `<!doctype html><html><head><title>t</title></head><body>
<script>window.__INITIAL_STATE__=${JSON.stringify(state)}</script>
<script>window.__OTHER__={"a":1}</script>
</body></html>`;
}

const noteId = '66aa0000000000001c0045d0';

const videoState = {
  note: {
    firstNoteId: noteId,
    noteDetailMap: {
      [noteId]: {
        note: {
          title: '一条视频笔记',
          desc: '文案在这里',
          imageList: [{ urlDefault: 'https://sns-img-bd.xhscdn.com/cover.jpg' }],
          video: { consumer: { originVideoKey: 'abc\\u002Fdef\\u002Fclip.mp4' } },
        },
      },
    },
  },
};

console.log('\n[抠 __INITIAL_STATE__]');
{
  const state = extractInitialState(xhsHtml(videoState));
  ok('能解析', state !== null);
  eq('能取到 firstNoteId', (state as typeof videoState).note.firstNoteId, noteId);

  // 括号配对：字符串里的 } 不能提前结束
  const tricky = `<script>window.__INITIAL_STATE__={"a":"}"}</script><script>var x=1;</script>`;
  eq('字符串里的括号不搞乱', extractInitialState(tricky), { a: '}' });

  eq('没有标记', extractInitialState('<html></html>'), null);

  // 裸 undefined 是小红书的真实情况
  const withUndefined = `<script>window.__INITIAL_STATE__={"a":undefined,"b":1}</script>`;
  ok('容忍 undefined', extractInitialState(withUndefined) !== null);
}

console.log('\n[小红书视频信息]');
{
  const meta = extractXhsVideo(xhsHtml(videoState));
  ok('有结果', meta !== null);
  eq('视频地址拼对了', meta?.videoUrl, 'https://sns-video-bd.xhscdn.com/abc/def/clip.mp4');
  eq('封面', meta?.coverUrl, 'https://sns-img-bd.xhscdn.com/cover.jpg');
  eq('标题', meta?.title, '一条视频笔记');
  eq('描述', meta?.desc, '文案在这里');
}

console.log('\n[没有视频的笔记]');
{
  const imageState = {
    note: {
      firstNoteId: noteId,
      noteDetailMap: {
        [noteId]: { note: { title: '图文', desc: '', imageList: [{ urlDefault: 'https://x/a.jpg' }] } },
      },
    },
  };
  eq('图文笔记返回 null', extractXhsVideo(xhsHtml(imageState)), null);
  eq('空 state', xhsVideoFromState(null), null);
  eq('缺 firstNoteId', xhsVideoFromState({ note: {} }), null);
}

console.log('\n[只有签名 url 的兜底]');
{
  const signed = {
    note: {
      firstNoteId: noteId,
      noteDetailMap: {
        [noteId]: {
          note: { title: 't', video: { url: 'https://sns-video-bd.xhscdn.com/signed.mp4?x=1' } },
        },
      },
    },
  };
  const meta = extractXhsVideo(xhsHtml(signed));
  eq('用 video.url', meta?.videoUrl, 'https://sns-video-bd.xhscdn.com/signed.mp4?x=1');
  eq('没有封面', meta?.coverUrl, null);
}

console.log('\n[抖音 HTML 兜底]');
{
  const html = `<html><script>{"desc":"抖音标题","playAddr":"https:\\u002F\\u002Fv3.douyinvod.com\\u002Fa.mp4","cover":"https:\\u002F\\u002Fp3.douyinpic.com\\u002Fc.jpg"}</script></html>`;
  const meta = douyinVideoFromHtml(html);
  ok('能取到', meta !== null);
  ok('地址还原', meta?.videoUrl.startsWith('https://v3.douyinvod.com/'), meta?.videoUrl);
  eq('标题', meta?.title, '抖音标题');

  eq('没有视频', douyinVideoFromHtml('<html>纯文字</html>'), null);
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
