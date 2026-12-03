/**
 * 分享 token 与模板数据的自检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/share-template.check.mts
 *
 * token 生成是安全边界：字符集太窄或长度太短就能被枚举。
 */
import { generateShareToken, isShareToken } from '../lib/noteShare';
import { NOTE_TEMPLATES, findTemplate } from '../lib/noteTemplates';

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

console.log('\n[token 形状]');
{
  const t = generateShareToken();
  ok('长度 18', t.length === 18, t.length);
  ok('只含安全字符', /^[23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ]+$/.test(t), t);
  ok('不含易混字符 0/O/1/l/I', !/[0O1lI]/.test(t), t);
  ok('自己认自己', isShareToken(t));
}

console.log('\n[token 不可预测]');
{
  const set = new Set<string>();
  for (let i = 0; i < 500; i += 1) set.add(generateShareToken());
  ok('500 次没有重复', set.size === 500, set.size);
  const tokens = [...set];
  ok('相邻两个不相同', tokens[0] !== tokens[1]);
}

console.log('\n[token 校验]');
{
  ok('太短拒绝', !isShareToken('abcdefgh')); // 8 字符
  ok('太长拒绝', !isShareToken('a'.repeat(40)));
  ok('含非法字符拒绝', !isShareToken('abcdefghijklmnop0')); // 带 0
  ok('空串拒绝', !isShareToken(''));
  ok('正常通过', isShareToken(generateShareToken()));
}

console.log('\n[模板完整性]');
{
  ok('至少有 5 个模板', NOTE_TEMPLATES.length >= 5, NOTE_TEMPLATES.length);
  const ids = NOTE_TEMPLATES.map((t) => t.id);
  ok('id 不重复', new Set(ids).size === ids.length, ids);
  ok('每个都有名字', NOTE_TEMPLATES.every((t) => t.name.length > 0));
  ok('每个都有说明', NOTE_TEMPLATES.every((t) => t.desc.length > 0));
  ok('每个都有正文', NOTE_TEMPLATES.every((t) => t.content.trim().length > 20));
  // 模板正文必须是 Markdown：开头应是标题
  ok('正文以 # 标题开头', NOTE_TEMPLATES.every((t) => /^#\s/.test(t.content.trim())));
  eq('找不到返回 null', findTemplate('不存在'), null);
  eq('能找到', findTemplate('meeting')?.name, '会议纪要');
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
