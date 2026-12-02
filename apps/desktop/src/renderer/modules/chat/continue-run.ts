/**
 * 「继续」入口判定：最近一次 Run 因可续跑失败（步数上限 / 输出上限 / 空响应 / 模型网络中断）结束、
 * 未运行且已配置模型时提供；点击后发送一条“继续”用户消息续跑。
 */

import { isRecoverableFailure } from '@shared/agent-errors';
import type { MessageKey } from '@/app/i18n';
import type { ChatMessageView, ChatProjection } from './types';

/** 各可续跑场景对应的提示文案 key，未命中时回退到步数上限文案 */
const CONTINUE_HINT_KEYS: Record<string, MessageKey> = {
  RUN_MAX_STEPS: 'chat.maxStepsContinueHint',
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

/** 中日韩统一表意文字（含扩展 A 与兼容区），用于判断对话是否以中文为主。 */
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/**
 * 继续文案：刻意跟随“对话语言”，不随 UI 语言走，因此不进 i18n 字典。
 */
const CONTINUE_PROMPT = { zh: '继续', en: 'Continue' } as const;

/**
 * 对话是否以中文为主：最后一条非空用户消息含汉字即视为中文。
 * 说明：当前仅区分中/英；纯日文假名或韩文会回退英文，含汉字的日文会判为中文。
 */
const isChineseConversation = (messages: readonly ChatMessageView[]): boolean => {
  const lastUser = [...messages]
    .reverse()
    .find((message) => message.role === 'user' && message.content.trim());
  return HAN.test(lastUser?.content ?? '');
};

/**
 * 步数上限的继续文案：跟随“对话语言”，保持简短。
 */
export const continuePromptFor = (messages: readonly ChatMessageView[]): string =>
  isChineseConversation(messages) ? CONTINUE_PROMPT.zh : CONTINUE_PROMPT.en;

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
