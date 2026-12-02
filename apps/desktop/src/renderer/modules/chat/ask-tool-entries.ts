/**
 * 消息时间线：把 ask_user 工具调用与提问按出现顺序配对，保证问答卡留在原始位置。
 */

import type { ChatAskUser, ChatToolCall } from './types';

/**
 * 时间线条目：普通工具调用或已配对的提问。
 */
export type ToolEntry =
  { kind: 'tool'; tool: ChatToolCall } | { kind: 'ask'; tool: ChatToolCall; ask: ChatAskUser };

/**
 * 生成按工具调用顺序排列的时间线条目；仅按显式 toolCallId 配对提问。
 */
export const buildToolEntries = (
  toolCalls: ChatToolCall[],
  askUsers: ChatAskUser[]
): ToolEntry[] => {
  const usedAskIds = new Set<string>();
  const entries: ToolEntry[] = [];

  for (const tool of toolCalls) {
    if (tool.name === 'save_file') continue;
    if (tool.name !== 'ask_user') {
      entries.push({ kind: 'tool', tool });
      continue;
    }

    const ask = askUsers.find(
      (item) => item.toolCallId === tool.id && !usedAskIds.has(item.requestId)
    );

    if (!ask) {
      entries.push({ kind: 'tool', tool });
      continue;
    }

    usedAskIds.add(ask.requestId);
    entries.push({ kind: 'ask', tool, ask });
  }

  return entries;
};

/**
 * 未被任何工具调用配对的提问；用于工具调用缺失时的兜底展示。
 */
export const unmatchedAskUsers = (entries: ToolEntry[], askUsers: ChatAskUser[]): ChatAskUser[] => {
  const matched = new Set(
    entries.flatMap((entry) => (entry.kind === 'ask' ? [entry.ask.requestId] : []))
  );
  return askUsers.filter((ask) => !matched.has(ask.requestId));
};
