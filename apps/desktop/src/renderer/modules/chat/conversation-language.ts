/**
 * 对话语言判定：让面向用户、但又需跟随「对话语言」（而非 UI 语言）的文案保持一致。
 *
 * 仅有中 / 英两档：最后一条非空用户消息含汉字即视为中文，否则英文。
 * 局限：纯日文假名或韩文会回退英文，含汉字的日文会判为中文。
 */
import type { AppLanguage } from '@shared/ipc/contracts';
import type { ChatMessageView } from './types';

/** 中日韩统一表意文字（含扩展 A 与兼容区），用于判断对话是否以中文为主。 */
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/**
 * 由当前会话消息推断对话语言：取最后一条非空用户消息。
 */
export const conversationLanguageFor = (messages: readonly ChatMessageView[]): AppLanguage => {
  const lastUser = [...messages]
    .reverse()
    .find((message) => message.role === 'user' && message.content.trim());
  return HAN.test(lastUser?.content ?? '') ? 'zh-CN' : 'en-US';
};
