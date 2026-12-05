/**
 * 「继续」入口判定：最近一次 Run 因可续跑失败（步数上限 / 输出上限 / 空响应 / 模型网络中断）结束、
 * 未运行且已配置模型时提供；点击后发送一条“继续”用户消息续跑。
 */

import { isRecoverableFailure } from '@shared/agent-errors';
import type { MessageKey } from '@/app/i18n';
import { conversationLanguageFor } from './conversation-language';
import type { ChatMessageView, ChatProjection } from './types';

/** 各可续跑场景对应的提示文案 key，未命中时回退到步数上限文案 */
const CONTINUE_HINT_KEYS: Record<string, MessageKey> = {
  RUN_MAX_STEPS: 'chat.maxStepsContinueHint',
  RUN_BUDGET_EXCEEDED: 'chat.maxStepsContinueHint',
  AGENT_OUTPUT_LIMIT: 'chat.continuePausedHint',
  AGENT_EMPTY_RESPONSE: 'chat.continuePausedHint',
  PROVIDER_STREAM_FAILED: 'chat.streamFailedContinueHint',
  PROVIDER_TIMEOUT: 'chat.timeoutContinueHint'
};

/**
 * 继续条提示文案 key：按失败原因区分（步数上限 / 输出上限 / 空响应 / 模型网络中断）。
 */
export const continueHintFor = (errorCode: string | undefined): MessageKey =>
  (errorCode && CONTINUE_HINT_KEYS[errorCode]) || 'chat.maxStepsContinueHint';

/**
 * 继续文案：刻意跟随“对话语言”，不随 UI 语言走，因此不进 i18n 字典。
 */
const CONTINUE_PROMPT = { zh: '继续', en: 'Continue' } as const;

/**
 * 步数上限的继续文案：跟随“对话语言”，保持简短。
 */
export const continuePromptFor = (messages: readonly ChatMessageView[]): string =>
  conversationLanguageFor(messages) === 'zh-CN' ? CONTINUE_PROMPT.zh : CONTINUE_PROMPT.en;

/**
 * 实际发送的继续消息：简短「继续」，语言跟随对话。
 */
export const continueMessageFor = (projection: ChatProjection): string =>
  continuePromptFor(projection.messages);

interface ContinueOfferOptions {
  /** 是否正在运行（含乐观运行态） */
  running: boolean;
  /** 是否已选择服务商与模型，能发起新 Run */
  hasModel: boolean;
}

/**
 * 判断是否展示“继续”入口：可续跑失败（status 为 interrupted）、未运行且已配置模型。
 */
export const shouldOfferContinue = (
  projection: ChatProjection,
  options: ContinueOfferOptions
): boolean =>
  projection.status === 'interrupted' &&
  isRecoverableFailure(projection.errorCode) &&
  !options.running &&
  options.hasModel;
