/**
 * 快捷指令输入判定的自检
 *
 *   pnpm --filter @pb/core check:quick
 *
 * 这一层决定"手机双击背面之后，存的是文章还是速记"。
 * 判错的代价很具体：把整段分享文案当正文存下来，或者把一句话当链接去抓。
 */
import { detectQuickInput } from '../src/quickInput.ts';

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

const link = (u: string, rest = '') => ({ kind: 'link', url: u, rest });

console.log('\n[纯链接：微信公众号]');
{
  const url = 'https://mp.weixin.qq.com/s/hQPHsxp75jp5v6MDMRTPIQ';
  eq('识别为链接', detectQuickInput(url), link(url));
}

console.log('\n[带分享文案的粘贴]');
{
  const text = `存好！Obsidian全系列保姆指南
https://mp.weixin.qq.com/s/abc123
复制此链接，打开微信查看`;
  const r = detectQuickInput(text);
  eq('识别为链接', r.kind, 'link');
  eq('URL 正确', r.kind === 'link' ? r.url : null, 'https://mp.weixin.qq.com/s/abc123');
  // 分享模板里的噪声不该被留成摘要
  eq('噪声被清掉，rest 为空', r.kind === 'link' ? r.rest : null, '存好！Obsidian全系列保姆指南');
}

console.log('\n[小红书 / 抖音短链]');
{
  eq(
    '小红书',
    detectQuickInput('https://www.xiaohongshu.com/explore/abc?xsec_token=xyz'),
    link('https://www.xiaohongshu.com/explore/abc?xsec_token=xyz'),
  );
  eq(
    '抖音',
    detectQuickInput('7.99 复制打开抖音，看看【某某】 https://v.douyin.com/iABCDE/'),
    link('https://v.douyin.com/iABCDE/'),
  );
}

console.log('\n[没有链接：当作速记]');
{
  eq('一句话', detectQuickInput('记得买牛奶'), { kind: 'note', text: '记得买牛奶' });
  eq(
    '多行',
    detectQuickInput('想法一\n\n想法二'),
    { kind: 'note', text: '想法一\n想法二' },
  );
}

console.log('\n[空输入]');
{
  eq('空字符串', detectQuickInput(''), { kind: 'empty' });
  eq('只有空白', detectQuickInput('   \n\t  '), { kind: 'empty' });
  eq('只有噪声', detectQuickInput('复制链接\n————'), { kind: 'empty' });
}

console.log('\n[不换行的长段落里带链接]');
{
  const r = detectQuickInput('看看这个 https://example.com/a?b=1 很有意思');
  eq('识别为链接', r.kind, 'link');
  eq('URL 正确', r.kind === 'link' ? r.url : null, 'https://example.com/a?b=1');
  eq('链接以外的文字留作摘要', r.kind === 'link' ? r.rest : null, '看看这个 很有意思');
}

console.log('\n[中文括号包裹的链接]');
{
  eq(
    '中文右括号不吞进 URL',
    detectQuickInput('（https://example.com/x）'),
    link('https://example.com/x'),
  );
}

console.log('\n[非 http 的一律当速记]');
{
  eq('ftp 不算链接', detectQuickInput('ftp://example.com/a'), {
    kind: 'note',
    text: 'ftp://example.com/a',
  });
}

console.log('\n[行尾空格与全角空格]');
{
  eq(
    '全角空格被当成普通空白',
    detectQuickInput('https://example.com/a\u00a0'),
    link('https://example.com/a'),
  );
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
