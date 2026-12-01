/**
 * 上下文预算与 token 估算：供 Agent 循环在每次模型调用前判断是否压缩。
 */

import type { ChatMessage, ToolSchema } from '@nexus/providers';
import type { UsageSummary } from '@nexus/shared';

/**
 * 默认输出预留，Provider 未显式配置时使用。
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 131_072;

/**
 * 预算计算参数；安全余量按窗口比例计算，并保底 512 token。
 */
export interface ContextBudgetOptions {
  contextWindow: number;
  maxOutputTokens?: number;
  safetyRatio?: number;
  compactThreshold?: number;
}

/**
 * 实际生效的预算：可用输入 token 与自动压缩触发线。
 */
export interface ContextBudget {
  contextWindow: number;
  maxOutputTokens: number;
  safetyTokens: number;
  inputBudget: number;
  compactAt: number;
}

/**
 * 上下文构成估算：系统提示、工具 schema 与历史消息各自占比，仅用于展示。
 */
export interface ContextBreakdown {
  systemTokens: number;
  toolsTokens: number;
  historyTokens: number;
}

/**
 * 上下文准备结果；由宿主实现压缩与产物落盘。
 */
export interface ContextPreparation {
  messages: ChatMessage[];
  compacted?: boolean;
  beforeTokens?: number;
  afterTokens?: number;
  strategies?: string[];
  summaryRef?: string;
  snapshotRef?: string;
  artifactIds?: string[];
  usage?: UsageSummary;
  /** 上下文构成估算，供 UI/插件展示占比 */
  breakdown?: ContextBreakdown;
}

/**
 * 在每次模型调用前准备消息；失败会中止 Run。
 * actualInputTokens 为上一次模型调用返回的真实输入 token，用于校准字符估算。
 */
export type ContextPreparer = (
  messages: ChatMessage[],
  actualInputTokens?: number
) => Promise<ContextPreparation>;

/**
 * 上下文无法压入预算时抛出，交由 Agent 循环转为 run.failed。
 */
export class ContextLimitError extends Error {
  readonly code = 'CONTEXT_LIMIT_EXCEEDED';

  constructor(message: string) {
    super(message);
    this.name = 'ContextLimitError';
  }
}

const isPositiveFinite = (value: number): boolean => Number.isFinite(value) && value > 0;

/**
 * 计算输入预算：窗口减去输出预留与安全余量。
 */
export const createContextBudget = (options: ContextBudgetOptions): ContextBudget => {
  if (!isPositiveFinite(options.contextWindow)) {
    throw new Error('contextWindow must be a positive number');
  }

  const contextWindow = Math.floor(options.contextWindow);
  const maxOutputTokens = Math.floor(
    Math.min(options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, contextWindow - 1)
  );
  const safetyRatio = options.safetyRatio ?? 0.05;
  const safetyTokens = Math.max(512, Math.ceil(contextWindow * safetyRatio));
  const inputBudget = Math.max(1, contextWindow - maxOutputTokens - safetyTokens);
  const compactThreshold = options.compactThreshold ?? 0.7;

  return {
    contextWindow,
    maxOutputTokens,
    safetyTokens,
    inputBudget,
    compactAt: Math.max(1, Math.floor(inputBudget * compactThreshold))
  };
};

/**
 * CJK 与假名/韩文范围；这些字符按 1 字符 1 token 估算。
 */
const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

/**
 * 粗略估算文本 token；CJK 按 1 字符 1 token，其他按 4 字符 1 token。
 */
export const estimateTextTokens = (text: string): number => {
  if (!text) return 0;
  const cjkCount = text.match(CJK_PATTERN)?.length ?? 0;
  const otherCount = Math.max(0, text.length - cjkCount);
  return cjkCount + Math.ceil(otherCount / 4);
};

/**
 * 计算需要计入预算的 reasoning 下标。
 * 携带 tools 时 Provider 全量回传历史 reasoning（如 DeepSeek），需全部计入；
 * 未携带 tools 时不回传 reasoning，无需计入，避免高估上下文导致不必要的压缩。
 */
const selectReasoningIndices = (messages: readonly ChatMessage[], all: boolean): Set<number> => {
  const indices = new Set<number>();
  if (!all) return indices;

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (message?.role === 'assistant' && message.reasoning?.trim()) indices.add(index);
  }
  return indices;
};

/**
 * 整段上下文与工具 schema 的 token 估算；reasoning 只计入会被回传的最近若干条。
 */
export const estimateMessagesTokens = (
  messages: readonly ChatMessage[],
  tools?: readonly ToolSchema[]
): number => {
  const reasoningIndices = selectReasoningIndices(messages, Boolean(tools?.length));
  let messageTokens = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (!message) continue;
    const toolCallTokens = message.toolCalls
      ? estimateTextTokens(JSON.stringify(message.toolCalls))
      : 0;
    const reasoningTokens =
      reasoningIndices.has(index) && message.reasoning ? estimateTextTokens(message.reasoning) : 0;
    messageTokens += 4 + estimateTextTokens(message.content) + reasoningTokens + toolCallTokens;
  }
  const toolTokens = tools?.length ? estimateTextTokens(JSON.stringify(tools)) : 0;
  return messageTokens + toolTokens;
};
