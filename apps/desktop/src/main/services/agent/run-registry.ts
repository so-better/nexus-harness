/**
 * 活跃 Run 注册表：约束每个 Session 同时最多一个 Run。
 */
import type { AgentQueueInput } from '@shared/ipc/contracts';

export interface ActiveRun {
  runId: string;
  sessionId: string;
  senderId: number;
  controller: AbortController;
  /** 运行中排队的用户引导输入，由 Agent 循环在步与步之间取走注入 */
  pendingInputs?: AgentQueueInput[];
}

const activeRuns = new Map<string, ActiveRun>();

/**
 * 查询会话当前活跃 Run。
 */
export const getRunForSession = (sessionId: string): ActiveRun | undefined =>
  [...activeRuns.values()].find((run) => run.sessionId === sessionId);

/**
 * 判断会话是否已有运行中的 Run。
 */
export const hasRunForSession = (sessionId: string): boolean =>
  getRunForSession(sessionId) !== undefined;

/**
 * 是否存在任意活跃 Run。
 */
export const hasActiveRuns = (): boolean => activeRuns.size > 0;

/** 是否存在除当前 Run 之外的其他活跃 Run。 */
export const hasOtherActiveRuns = (runId?: string): boolean =>
  [...activeRuns.values()].some((run) => run.runId !== runId);

/**
 * 按 runId 查询活跃 Run。
 */
export const getRun = (runId: string): ActiveRun | undefined => activeRuns.get(runId);

/**
 * 注册新 Run；会话已有 Run 时拒绝。
 */
export const registerRun = (run: ActiveRun): void => {
  if (hasRunForSession(run.sessionId)) throw new Error('SESSION_BUSY');
  activeRuns.set(run.runId, run);
};

/**
 * 注销 Run。
 */
export const unregisterRun = (runId: string): void => {
  activeRuns.delete(runId);
};

/**
 * 向会话当前活跃 Run 追加一条用户引导输入；无活跃 Run 时返回 false。
 */
export const enqueueRunInput = (sessionId: string, input: AgentQueueInput): boolean => {
  const run = getRunForSession(sessionId);
  if (!run) return false;
  (run.pendingInputs ??= []).push(input);
  return true;
};

/**
 * 取走并清空某个 Run 的排队输入，供 Agent 循环注入。
 */
export const takeRunInputs = (runId: string): AgentQueueInput[] => {
  const run = activeRuns.get(runId);
  if (!run?.pendingInputs?.length) return [];
  const inputs = run.pendingInputs;
  run.pendingInputs = [];
  return inputs;
};
