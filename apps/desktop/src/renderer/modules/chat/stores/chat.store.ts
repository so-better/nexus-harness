/**
 * 聊天 store：缓存会话事件、运行状态、审批与临时工作目录。
 */

import { reactive, ref } from 'vue';
import { defineStore } from 'pinia';
import { t } from '@/app/i18n';
import { appendAgentEvent } from '../event-cache';
import type { MessageFileReference, NexusEvent } from '@shared/events';
import type { AskUserAnswer } from '@shared/ask-user';
import {
  answerAskUser as answerAskUserApi,
  cancelAgent,
  cancelAgentSession,
  loadEvents,
  queueAgentInput,
  resolveApproval,
  runAgent,
  subscribeAgentEvents
} from '../api/chat.api';
import { useProviderSelection } from '../provider-selection';
import { useSessionRoots } from '@/composables/use-session-roots';

/**
 * 每个会话独立缓存事件，切换会话时不丢后台事件。
 */
export const useChatStore = defineStore('chat', () => {
  const error = ref<string | undefined>();
  const { roots, rootPaths, loadRoots, addRoot, removeRoot } = useSessionRoots((message) => {
    error.value = message;
  });

  const providerSelection = useProviderSelection((message) => {
    error.value = message;
  });
  const { providers, providerId, modelId, models, refreshProviders, setProvider, setModel } =
    providerSelection;

  const eventsBySession = reactive<Record<string, NexusEvent[]>>({});
  const loadedSessions = reactive<Record<string, boolean>>({});
  const runningBySession = reactive<Record<string, boolean>>({});
  const runIds = reactive<Record<string, string>>({});
  /** 无人值守（按会话）：跨轮自动续跑到总步数预算；由输入区开关切换，随会话保留。 */
  const unattendedBySession = reactive<Record<string, boolean>>({});
  const unattendedFor = (sessionId: string): boolean => unattendedBySession[sessionId] === true;
  const setUnattended = (sessionId: string, value: boolean): void => {
    unattendedBySession[sessionId] = value;
  };

  let unsubscribe: (() => void) | undefined;
  let initialized = false;

  /**
   * 初始化 Provider 列表与事件订阅；重复调用安全。
   */
  const initialize = async (): Promise<void> => {
    if (initialized) return;
    initialized = true;
    await refreshProviders();
    unsubscribe = subscribeAgentEvents((event) => {
      appendAgentEvent(eventsBySession, runningBySession, runIds, event);
      // 删除会话时同时清掉“已加载”标记，避免按 id 常驻
      if (event.type === 'session.removed') delete loadedSessions[event.sessionId];
    });
  };

  /**
   * 释放事件订阅。
   */
  const dispose = (): void => {
    unsubscribe?.();
    unsubscribe = undefined;
    initialized = false;
  };

  /**
   * 会话是否已有事件（历史已加载或后台事件先到），用于判断投影是否代表真实状态。
   */
  const hasEvents = (sessionId: string): boolean => eventsBySession[sessionId] !== undefined;

  /**
   * 读取会话历史；已加载的会话直接复用缓存。
   */
  const loadHistory = async (sessionId: string): Promise<void> => {
    if (loadedSessions[sessionId]) return;

    try {
      eventsBySession[sessionId] = await loadEvents(sessionId);
      loadedSessions[sessionId] = true;
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  };

  /**
   * 发送消息；会话、模型与目录必须已确定。
   */
  const dispatchRun = async (
    sessionId: string,
    prompt: string,
    extra: {
      editMessageId?: string;
      regenerateMessageId?: string;
      imagePaths?: string[];
      references?: MessageFileReference[];
    } = {}
  ): Promise<boolean> => {
    if (!providerId.value) {
      error.value = t('chat.needsProvider');
      return false;
    }
    if (!modelId.value) {
      error.value = t('chat.needsModel');
      return false;
    }
    error.value = undefined;
    runningBySession[sessionId] = true;
    try {
      const result = await runAgent({
        sessionId,
        prompt,
        rootPaths: [...rootPaths.value],
        providerId: providerId.value,
        modelId: modelId.value,
        ...(unattendedBySession[sessionId] ? { unattended: true } : {}),
        ...extra
      });
      runIds[sessionId] = result.runId;
      return true;
    } catch (reason) {
      runningBySession[sessionId] = false;
      error.value = reason instanceof Error ? reason.message : String(reason);
      return false;
    }
  };

  /**
   * 发送新消息。
   */
  const send = async (
    sessionId: string,
    prompt: string,
    imagePaths?: string[],
    references?: MessageFileReference[],
    attachmentIds?: string[]
  ): Promise<boolean> =>
    dispatchRun(sessionId, prompt, {
      ...(imagePaths ? { imagePaths } : {}),
      ...(references ? { references } : {}),
      ...(attachmentIds?.length ? { attachmentIds } : {})
    });

  /**
   * 运行中追加用户引导；失败写入 error 并返回 false。
   */
  const queueUserInput = async (
    sessionId: string,
    prompt: string,
    imagePaths?: string[],
    references?: MessageFileReference[],
    attachmentIds?: string[]
  ): Promise<boolean> => {
    error.value = undefined;
    try {
      await queueAgentInput({
        sessionId,
        prompt,
        ...(imagePaths?.length ? { imagePaths } : {}),
        ...(references?.length ? { references } : {}),
        ...(attachmentIds?.length ? { attachmentIds } : {})
      });
      return true;
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
      return false;
    }
  };

  /**
   * 编辑用户消息并重新发送。
   */
  const editMessage = async (
    sessionId: string,
    messageId: string,
    prompt: string,
    references?: MessageFileReference[],
    attachmentIds?: string[]
  ): Promise<boolean> =>
    dispatchRun(sessionId, prompt, {
      editMessageId: messageId,
      ...(references ? { references } : {}),
      ...(attachmentIds?.length ? { attachmentIds } : {})
    });

  /**
   * 基于当前上下文重新生成指定助手回复。
   */
  const regenerateMessage = async (
    sessionId: string,
    messageId: string,
    prompt: string
  ): Promise<boolean> => dispatchRun(sessionId, prompt, { regenerateMessageId: messageId });

  /**
   * 停止当前会话的 Run。
   */
  const stop = async (sessionId: string): Promise<void> => {
    try {
      const runId = runIds[sessionId];
      if (!runId) {
        await cancelAgentSession(sessionId);
        return;
      }
      const result = await cancelAgent(runId);
      if (!result.cancelled) await cancelAgentSession(sessionId);
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  };

  /**
   * 提交审批决定。
   */
  const decideApproval = async (approvalId: string, approved: boolean): Promise<void> => {
    try {
      await resolveApproval(approvalId, approved);
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  };

  /**
   * 回答 Agent 提问；取消时传 undefined。
   */
  const answerAskUser = async (
    requestId: string,
    answers: AskUserAnswer[] | undefined
  ): Promise<boolean> => {
    error.value = undefined;
    try {
      const result = await answerAskUserApi({
        requestId,
        answers: answers ?? [],
        cancelled: answers === undefined
      });
      if (!result.resolved) {
        error.value = t('chat.askUserNotPending');
        return false;
      }
      return true;
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : String(reason);
      return false;
    }
  };

  /**
   * 清空错误提示。
   */
  const clearError = (): void => {
    error.value = undefined;
  };

  return {
    providers,
    providerId,
    modelId,
    models,
    roots,
    rootPaths,
    error,
    unattendedFor,
    setUnattended,
    eventsBySession,
    runningBySession,
    hasEvents,
    initialize,
    refreshProviders,
    dispose,
    loadHistory,
    send,
    queueUserInput,
    editMessage,
    regenerateMessage,
    stop,
    decideApproval,
    answerAskUser,
    loadRoots,
    addRoot,
    removeRoot,
    setProvider,
    setModel,
    clearError
  };
});
