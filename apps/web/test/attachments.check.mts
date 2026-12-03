/**
 * 附件规则的直检
 *
 *   node node_modules/tsx/dist/cli.mjs apps/web/test/attachments.check.mts
 *
 * 重点：
 *   - 非图片不能被送去 sharp 转码（会 500）
 *   - 文件名清洗（导出 zip 时它就是真实路径）
 *   - Markdown 片段形态（图片 vs 链接）
 */
import {
  MAX_ATTACHMENT_BYTES,
  attachmentMarkdown,
  extOf,
  formatBytes,
  isAllowedAttachmentSize,
  kindForMime,
  safeFileName,
} from '../lib/attachmentRules';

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

console.log('\n[MIME → 类型]');
{
  eq('png', kindForMime('image/png'), 'image');
  eq('webp', kindForMime('image/webp'), 'image');
  eq('svg', kindForMime('image/svg+xml'), 'image');
  eq('pdf', kindForMime('application/pdf'), 'pdf');
  eq('mp4', kindForMime('video/mp4'), 'video');
  eq('mp3', kindForMime('audio/mpeg'), 'audio');
  eq('zip', kindForMime('application/zip'), 'file');
  eq('docx', kindForMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'file');
}

console.log('\n[空 MIME：按扩展名兜底]');
{
  eq('拖拽 .png 浏览器没给 MIME', kindForMime('', 'shot.png'), 'image');
  eq('.jpg', kindForMime('', 'a.JPG'), 'image');
  eq('.pdf', kindForMime('', '说明.pdf'), 'pdf');
  eq('.md 当普通文件', kindForMime('', 'note.md'), 'file');
  eq('没有扩展名', kindForMime('', 'README'), 'file');
}

console.log('\n[文件名清洗]');
{
  eq('路径分隔符', safeFileName('../../etc/passwd'), '.._.._etc_passwd');
  eq('Windows 非法字符', safeFileName('a:b*c?d"e<f>g|h'), 'a_b_c_d_e_f_g_h');
  eq('换行与控制符', safeFileName('a\nb\tc'), 'a b c');
  ok('超长被截断', safeFileName('x'.repeat(300)).length <= 120);
  eq('空名有兜底', safeFileName('   ', '附件'), '附件');
  eq('保留中文', safeFileName('会议纪要 2026.pdf'), '会议纪要 2026.pdf');
}

console.log('\n[扩展名]');
{
  eq('png', extOf('a.png'), 'png');
  eq('大写转小写', extOf('a.PNG'), 'png');
  eq('多点取最后一段', extOf('a.tar.gz'), 'gz');
  eq('没有扩展名', extOf('README'), '');
}

console.log('\n[插入正文的 Markdown]');
{
  eq(
    '图片是 ![]()',
    attachmentMarkdown({ assetId: 'abc', name: '图.png', mime: 'image/png' }),
    '![图.png](/api/v1/assets/abc)',
  );
  eq(
    'PDF 是 []()',
    attachmentMarkdown({ assetId: 'abc', name: '报告.pdf', mime: 'application/pdf' }),
    '[报告.pdf](/api/v1/assets/abc)',
  );
  eq(
    '空 MIME 但扩展名是图片',
    attachmentMarkdown({ assetId: 'abc', name: 'x.jpg', mime: '' }),
    '![x.jpg](/api/v1/assets/abc)',
  );
  // 名字里的方括号会破坏 Markdown 语法
  eq(
    '名字里的方括号被去掉',
    attachmentMarkdown({ assetId: 'abc', name: 'a[1].pdf', mime: 'application/pdf' }),
    '[a1.pdf](/api/v1/assets/abc)',
  );
}

console.log('\n[大小限制]');
{
  ok('1KB 可以', isAllowedAttachmentSize(1024));
  ok('刚好 25MB 可以', isAllowedAttachmentSize(MAX_ATTACHMENT_BYTES));
  ok('超 1 字节不行', !isAllowedAttachmentSize(MAX_ATTACHMENT_BYTES + 1));
  ok('0 字节不行', !isAllowedAttachmentSize(0));
  ok('负数不行', !isAllowedAttachmentSize(-5));
  ok('NaN 不行', !isAllowedAttachmentSize(Number.NaN));
}

console.log('\n[人类可读大小]');
{
  eq('B', formatBytes(512), '512 B');
  eq('KB', formatBytes(2048), '2 KB');
  eq('MB', formatBytes(3 * 1024 * 1024), '3.0 MB');
  eq('异常值', formatBytes(Number.NaN), '0 B');
}

console.log(`\n结果：${pass} 通过，${fail} 失败\n`);
if (fail > 0) process.exit(1);
