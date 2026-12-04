/**
 * 页脚样板文识别的自检
 *   node node_modules/tsx/dist/cli.mjs packages/core/test/boilerplate.check.ts
 *
 * 误判代价不对称：
 *   - 漏判：用户看到一屏"京ICP备…"（体验差但不丢数据）
 *   - 误判：真实文章被判成"没抓到"（更糟）
 * 所以两个方向都要测。
 */
import { looksLikeBoilerplate } from '../src/adapters/shared.ts';

let pass = 0;
let fail = 0;

function ok(label: string, condition: boolean): void {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}`);
  }
}

/** 抖音页脚原文（用户截图里那段） */
const douyinFooter = [
  '2026 © 抖音',
  '京ICP备16016397号-3',
  '京公网安备11010802050006号',
  '电子营业执照',
  '信息网络传播视听节目许可证 0126733',
  '广播电视节目制作经营许可证（京）字第11313号',
  '增值电信业务经营许可证 京B2-20170846',
  '网络文化经营许可证 京网文〔2025〕0181-061号',
  '互联网宗教信息服务许可证 京（2025）0000017',
  '药品医疗器械网络信息服务备案 （京）网药械信息备字（2023）第00570号',
  '互联网新闻信息服务许可证 11220230001',
  '（京）人服证字〔2026〕第0600005023号',
  '网络谣言曝光台',
  '网上有害信息举报',
].join('\n');

console.log('\n[样板文要判出来]');
{
  ok('抖音页脚', looksLikeBoilerplate(douyinFooter));
  ok('只有三行许可证也算', looksLikeBoilerplate('ICP备123号\n公网安备456号\n营业执照'));
  ok('混合少量正文但绝大多数是样板', looksLikeBoilerplate(`今天想聊聊摄影\n${douyinFooter}`));
}

console.log('\n[真实文章不能误判]');
{
  const article = [
    '这本书讲的是城市里的野生植物。',
    '作者用三年时间记录了 120 种常见的路边植物。',
    '他提到一个细节：蒲公英的种子在雨天是闭合的。',
    '书中还附了一张手绘地图，标出了观察点。',
    '整体读下来，更像一本田野笔记，而不是植物图鉴。',
    '如果你也喜欢在通勤路上东张西望，这本书会很合适。',
  ].join('\n');
  ok('普通文章', !looksLikeBoilerplate(article));

  const withLicenseMention = `${article}\n本书由某某出版社出版，图书经营许可证可在官网查询。`;
  ok('文章里提一次许可证不算', !looksLikeBoilerplate(withLicenseMention));

  ok('空文本不算', !looksLikeBoilerplate(''));
  ok('很短的一句不算', !looksLikeBoilerplate('好的'));
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
