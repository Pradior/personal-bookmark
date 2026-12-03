/**
 * 内置笔记模板
 *
 * 为什么放在代码里而不是数据库：模板是"产品内容"，跟着版本走；
 * 存库里反而要处理"用户删了内置模板还要不要恢复"这类问题。
 * 用户自定义模板是后续阶段（存 DB），这里先把最常用的几个做出来。
 */

export type NoteTemplate = {
  id: string;
  name: string;
  desc: string;
  /** 预填正文 */
  content: string;
  /** 预填标签 */
  tags: string[];
};

export const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: 'meeting',
    name: '会议纪要',
    desc: '时间、参与人、结论、待办',
    tags: ['会议'],
    content: `# 会议纪要

**时间**：
**参与人**：
**主题**：

## 结论

- 

## 待办

- [ ] 
- [ ] 

## 讨论要点

1. 
`,
  },
  {
    id: 'reading',
    name: '读书笔记',
    desc: '核心观点、金句、我的想法',
    tags: ['读书'],
    content: `# 书名

**作者**：
**读完时间**：

## 一句话总结


## 核心观点

1. 

## 金句

> 

## 我的想法

`,
  },
  {
    id: 'weekly',
    name: '周报',
    desc: '本周完成、问题、下周计划',
    tags: ['周报'],
    content: `# 周报

## 本周完成

- 

## 遇到的问题

- 

## 下周计划

- 
`,
  },
  {
    id: 'idea',
    name: '灵感收集',
    desc: '随手一条，之后再整理',
    tags: ['灵感'],
    content: `# 灵感

## 想法


## 为什么有意思


## 怎么验证

`,
  },
  {
    id: 'retro',
    name: '项目复盘',
    desc: '目标、结果、做对了什么、下次改什么',
    tags: ['复盘'],
    content: `# 项目复盘

**项目**：
**周期**：

## 目标与结果

| 目标 | 结果 |
|---|---|
|  |  |

## 做对了什么

- 

## 下次改什么

- 
`,
  },
  {
    id: 'article',
    name: '文章草稿',
    desc: '标题、开头、正文骨架',
    tags: ['写作'],
    content: `# 标题

> 一句话说明这篇文章解决什么问题。

## 开头

## 正文

### 论点一

### 论点二

## 结尾

`,
  },
];

export function findTemplate(id: string): NoteTemplate | null {
  return NOTE_TEMPLATES.find((t) => t.id === id) ?? null;
}
