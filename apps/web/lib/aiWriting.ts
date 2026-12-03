/**
 * AI 写作的纯逻辑（提示词 + 结果落地）
 *
 * 和网络调用分开：这样"结果怎么插进正文"可以离线测，
 * 不用为了测一个字符串拼接去调 API。
 */

export type AiAction = 'polish' | 'summarize' | 'continue' | 'translate' | 'todos';

export type AiActionSpec = {
  id: AiAction;
  label: string;
  hint: string;
  /** 结果插到哪：替换选区 / 替换全文 / 顶部插入 / 末尾追加 */
  mode: 'replace' | 'prepend' | 'append';
  /** 每次要点消耗的大致字数上限，用于限制 max_tokens */
  maxTokens: number;
};

export const AI_ACTIONS: AiActionSpec[] = [
  {
    id: 'polish',
    label: '润色',
    hint: '改通顺、去掉重复，保留原意与结构',
    mode: 'replace',
    maxTokens: 3000,
  },
  {
    id: 'summarize',
    label: '摘要',
    hint: '提炼 3~5 条要点，插到正文开头',
    mode: 'prepend',
    maxTokens: 800,
  },
  {
    id: 'continue',
    label: '续写',
    hint: '顺着当前内容再写 200~400 字',
    mode: 'append',
    maxTokens: 1200,
  },
  {
    id: 'translate',
    label: '译成中文',
    hint: '外文内容译成中文，保留 Markdown 结构',
    mode: 'replace',
    maxTokens: 3000,
  },
  {
    id: 'todos',
    label: '提取待办',
    hint: '把文中的行动项抽成 - [ ] 清单，追加到末尾',
    mode: 'append',
    maxTokens: 800,
  },
];

export function findAiAction(id: string): AiActionSpec | null {
  return AI_ACTIONS.find((a) => a.id === id) ?? null;
}

const SYSTEM = [
  '你是一个中文写作助手，帮用户整理个人笔记。',
  '规则：',
  '1. 只输出结果本身，不要解释、不要寒暄、不要用「好的」开头。',
  '2. 保持 Markdown 格式；原文里的标题层级、列表、代码块不要破坏。',
  '3. 不要编造原文没有的事实、数字或引用。',
  '4. 输出语言与用户笔记一致（除非任务要求翻译）。',
].join('\n');

export type PromptInput = {
  action: AiAction;
  /** 笔记标题（给模型一点上下文） */
  title: string;
  /** 要处理的正文（可能是选区） */
  text: string;
};

/** 生成给模型的 user 消息 */
export function buildWritingPrompt(input: PromptInput): { system: string; user: string } {
  const title = input.title.trim() || '（无标题）';
  const spec = findAiAction(input.action);

  const instruction =
    input.action === 'polish'
      ? '请润色下面这段笔记：让表达更清楚、去掉重复，但不要改变原意，也不要增删信息点。'
      : input.action === 'summarize'
        ? '请把下面这段笔记提炼成 3~5 条要点，用 Markdown 无序列表输出，每条一句话。'
        : input.action === 'continue'
          ? '请顺着下面这段笔记继续写 200~400 字，风格与原文一致，不要重复原文内容，也不要另起一个标题。'
          : input.action === 'translate'
            ? '请把下面的内容译成中文，保留 Markdown 结构与专有名词原样。'
            : '请从下面这段笔记里提取所有可以执行的待办，用 Markdown 任务列表输出（每行 - [ ] 开头），不要输出其它内容。';

  return {
    system: SYSTEM,
    user: [
      instruction,
      '',
      `【笔记标题】${title}`,
      '',
      '【正文】',
      input.text.trim() || '（空）',
      '',
      spec ? `（任务：${spec.label}）` : '',
    ].join('\n'),
  };
}

/**
 * 把模型输出插进正文。
 *
 * - replace：替换选区（没选区就是全文）
 * - prepend：在开头插入一段，带空行分隔
 * - append：追加到末尾
 */
export function applyAiResult(options: {
  content: string;
  action: AiAction;
  result: string;
  /** 用户选中的文字；为空表示处理全文 */
  selection?: string | null;
}): string {
  const { content, action, selection } = options;
  // 模型偶尔会包一层 ``` 或夹带「好的，」——清掉
  const clean = sanitizeResult(options.result);
  if (!clean) return content;

  const spec = findAiAction(action);
  if (!spec) return content;

  if (spec.mode === 'prepend') {
    const sep = content.trim().length > 0 ? '\n\n' : '';
    return `${clean}${sep}${content}`;
  }

  if (spec.mode === 'append') {
    const sep = content.trim().length > 0 ? '\n\n' : '';
    return `${content.trimEnd()}${sep}${clean}\n`;
  }

  // replace
  if (selection && selection.length > 0) {
    // 只在“选区确实存在于正文”时替换，避免拼错位置
    const idx = content.indexOf(selection);
    if (idx >= 0) {
      return content.slice(0, idx) + clean + content.slice(idx + selection.length);
    }
  }
  return clean;
}

/** 清掉模型常见的多余包装 */
export function sanitizeResult(raw: string): string {
  let s = (raw ?? '').trim();
  // 整体被 ``` 包住（且不是真的代码块内容）时脱掉外壳
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(s);
  if (fenced && fenced[1]) s = fenced[1].trim();
  // 「好的，以下是…：」这种开场白
  s = s.replace(/^(好的|当然|没问题)[，,].{0,40}?[：:]\s*/u, '');
  return s.trim();
}
