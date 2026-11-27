/**
 * L1 自动分类：确定性规则引擎（SPEC §7.2）
 *
 * 为什么先做这一层：它 ~1ms、结果可解释、不需要模型。
 * L2（向量近邻）要 embedding，L3（LLM）要调 API —— 那两层是"锦上添花"，
 * 而 L1 已经能覆盖大部分常见内容。
 *
 * 设计原则（照 SPEC 里那句「AI 不替用户拍板，只站旁边递牌」）：
 *   - 只**加**标签，不删用户手动打的标签
 *   - 每个条目最多自动加 3 个标签，避免满屏花花绿绿
 *   - 不自动建集合、不自动归档 —— 那属于"替用户拍板"
 *
 * 纯函数，不碰数据库，方便单测。
 */

export type ClassifySource = 'wechat' | 'xhs' | 'douyin' | 'web' | 'manual';

export type ClassifyInput = {
  source: ClassifySource;
  url: string | null;
  siteName: string | null;
  title: string | null;
  contentText: string;
  author?: string | null;
};

export type MatchSpec = {
  /** 只匹配这些来源 */
  sources?: ClassifySource[];
  /** 域名后缀匹配（含子域） */
  hosts?: string[];
  /** 标题命中任一关键词（权重最高） */
  titleAny?: string[];
  /** 正文命中任一关键词 */
  textAny?: string[];
  /** 正文必须全部包含 */
  textAll?: string[];
};

export type RuleAction = {
  tags?: string[];
  /**
   * 自动归入集合。默认规则里**刻意不用** —— 自动建文件夹太侵入，
   * 留给人手动决定。字段保留，将来用户可以自己写规则用。
   */
  collection?: string;
};

export type Rule = {
  name: string;
  match: MatchSpec;
  action: RuleAction;
  /** 数字小的先命中；同分时用于稳定排序 */
  priority?: number;
};

/* ── 内置规则 ───────────────────────────────────────── */

/**
 * 刻意保持精简：每条规则都有明确语义，命中不了就不打标签。
 * 宁可漏标，也不要给每条内容都糊上 5 个标签 —— 那样的标签没有检索价值。
 */
export const DEFAULT_RULES: Rule[] = [
  {
    name: 'AI / 大模型',
    priority: 10,
    match: {
      titleAny: ['AI', 'AIGC', '大模型', 'LLM', 'GPT', 'ChatGPT', 'Claude', 'Gemini', '智能体', 'Agent', '提示词'],
      textAny: ['大模型', '机器学习', '深度学习', '提示词工程', 'AIGC', '神经网络'],
    },
    action: { tags: ['AI'] },
  },
  {
    name: '编程开发',
    priority: 20,
    match: {
      hosts: ['github.com', 'gitlab.com', 'stackoverflow.com'],
      titleAny: ['代码', '编程', '前端', '后端', '算法', '开源', '框架', 'API'],
      textAny: ['TypeScript', 'JavaScript', 'Python', 'Rust', 'Golang', 'React', 'Vue', 'Docker', 'Kubernetes', 'SQL', '重构'],
    },
    action: { tags: ['编程'] },
  },
  {
    name: '效率工具',
    priority: 30,
    match: {
      titleAny: ['Obsidian', 'Notion', '笔记', '效率', '工作流', '自动化', '快捷键', '插件'],
      textAny: ['Obsidian', 'Notion', '快捷键', '工作流', '自动化脚本'],
    },
    action: { tags: ['效率'] },
  },
  {
    name: '数码硬件',
    priority: 40,
    match: {
      hosts: ['cnbeta.com.tw', 'ithome.com', 'sspai.com'],
      titleAny: ['芯片', '显卡', 'CPU', '评测', '路由器', 'NAS', '硬盘', '手机', '笔电'],
      textAny: ['处理器', '内存颗粒', '跑分', '接口', '功耗', '散热'],
    },
    action: { tags: ['数码'] },
  },
  {
    name: '设计',
    priority: 50,
    match: {
      titleAny: ['设计', '配色', '字体', '排版', '交互', 'UI', 'UX', 'Figma'],
      textAny: ['色彩搭配', '栅格', '设计规范', '视觉层级'],
    },
    action: { tags: ['设计'] },
  },
  {
    name: '教程方法',
    priority: 60,
    match: {
      titleAny: ['教程', '入门', '指南', '保姆级', '从零开始', '上手', '笔记'],
    },
    action: { tags: ['教程'] },
  },
  {
    name: '健康',
    priority: 70,
    match: {
      titleAny: ['健身', '减肥', '睡眠', '饮食', '体检', '跑步'],
      textAny: ['卡路里', '蛋白质', '有氧', '力量训练'],
    },
    action: { tags: ['健康'] },
  },
  {
    name: '理财',
    priority: 80,
    match: {
      titleAny: ['基金', '股票', '理财', '保险', '存款', '利率'],
    },
    action: { tags: ['理财'] },
  },
];

/** 每条内容最多自动加几个标签 */
const MAX_TAGS = 3;
/** 命中的最低分：至少一个标题词 或 两个正文词 */
const MIN_SCORE = 1;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 英文关键词按词边界匹配，避免 AI 命中 SAID、CSS 命中 PROCESS */
function countHits(haystack: string, words: string[] | undefined): number {
  if (!words || words.length === 0) return 0;
  let hits = 0;
  for (const word of words) {
    const isAscii = /^[\x20-\x7E]+$/.test(word);
    if (isAscii) {
      const re = new RegExp(`(^|[^a-zA-Z0-9])${escapeRegExp(word)}([^a-zA-Z0-9]|$)`, 'i');
      if (re.test(haystack)) hits += 1;
    } else if (haystack.includes(word)) {
      hits += 1;
    }
  }
  return hits;
}

function hostMatches(host: string | null, patterns: string[] | undefined): boolean {
  if (!host || !patterns) return false;
  const h = host.toLowerCase();
  return patterns.some((p) => h === p || h.endsWith(`.${p}`));
}

export type ClassifyResult = {
  /** 按分数从高到低，最多 MAX_TAGS 个 */
  tags: string[];
  collection: string | null;
  /** 命中的规则名，用于日志和"为什么打了这个标签" */
  hits: { rule: string; score: number }[];
};

/**
 * 对一条内容跑规则。
 *
 * 打分：域名 5 分、标题关键词 3 分、正文关键词 1 分。
 * 标题权重高是因为"标题是作者自己给的摘要"，比正文里偶然出现的词可靠。
 */
export function classify(input: ClassifyInput, rules: Rule[] = DEFAULT_RULES): ClassifyResult {
  const title = input.title ?? '';
  const text = input.contentText ?? '';
  const host = hostOf(input.url);

  const scored: { rule: Rule; score: number }[] = [];

  for (const rule of rules) {
    const m = rule.match;

    if (m.sources && !m.sources.includes(input.source)) continue;
    if (m.textAll && !m.textAll.every((w) => text.includes(w))) continue;

    let score = 0;
    if (hostMatches(host, m.hosts)) score += 5;
    score += countHits(title, m.titleAny) * 3;
    score += countHits(text, m.textAny);

    if (score >= MIN_SCORE) scored.push({ rule, score });
  }

  if (scored.length === 0) return { tags: [], collection: null, hits: [] };

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.rule.priority ?? 100) - (b.rule.priority ?? 100);
  });

  const tags: string[] = [];
  let collection: string | null = null;
  const hits: { rule: string; score: number }[] = [];

  for (const { rule, score } of scored) {
    hits.push({ rule: rule.name, score });
    for (const tag of rule.action.tags ?? []) {
      if (!tags.includes(tag) && tags.length < MAX_TAGS) tags.push(tag);
    }
    // 集合只取第一条命中规则的（多规则抢同一个集合没有意义）
    if (!collection && rule.action.collection) collection = rule.action.collection;
  }

  return { tags, collection, hits };
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}
