/**
 * 自动会话标题：用当前模型总结首条用户消息。
 * 模型偶尔会复读用户原文（撞上限）而非给标题，这里检测复读并用更严格的提示重试一次，
 * 仍失败时回退为截断文本。
 */

import type { ChatProvider, ProviderStreamEvent } from '@nexus/providers';
import { mt } from '../../i18n';
import type { ExplicitSkillInvocation, UsageSummary } from '@nexus/shared';

const TITLE_TIMEOUT_MS = 15_000;
const MAX_TITLE_LENGTH = 32;
/** 短于该长度的标题不判定为复读，避免误伤“打开百度”这类本就适合直接作标题的短消息 */
const MIN_ECHO_LENGTH = 8;

const TITLE_SYSTEM_PROMPT =
  'You generate a session title. Output only a title: do not answer, restate, quote, or continue the user message; no explanation, just the title. Requirements: concise, specific, distinguishable; at most 16 CJK characters or 32 characters; in the main language of the user message.';

const RETRY_SYSTEM_PROMPT =
  'You only write a title and must never restate or continue the user message. Output only one title of at most 16 CJK characters or 32 characters, with no other content, quotes, or punctuation.';

/**
 * 清理模型返回的标题，去掉 Markdown、引号与多余空白。
 */
export const sanitizeTitle = (value: string): string =>
  value
    .replace(/^#+\s*/, '')
    .replace(/["'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE_LENGTH);

/**
 * 用户消息的兜底标题。
 */
export const fallbackTitle = (prompt: string): string => {
  const line = prompt.split(/\r?\n/)[0]?.trim() ?? '';
  return sanitizeTitle(line) || mt('session.defaultTitle');
};

/**
 * 标题取材文本：显式调用已注册 Skill（`/skill-id [prompt]`）时只取技能后的正文，
 * 纯技能调用用技能名兜底，避免标题带上 `/skill-id` 前缀；非已注册 Skill 的斜杠文本原样保留。
 */
export const resolveTitleSubject = (
  rawPrompt: string,
  explicit: ExplicitSkillInvocation | undefined,
  skillName: string | undefined
): string => {
  if (!explicit || skillName === undefined) return rawPrompt.trim();
  return explicit.prompt || skillName;
};

/** 归一化文本用于比较，折叠空白 */
const normalizeText = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * 判断模型返回的是否只是用户消息的前缀（复读而非总结）。
 * 短消息本身适合直接作标题，不视为复读。
 */
export const looksLikeEcho = (title: string, prompt: string): boolean => {
  const trimmedTitle = normalizeText(title);
  const normalizedPrompt = normalizeText(prompt);
  if (normalizedPrompt.length <= MAX_TITLE_LENGTH) return false;
  return trimmedTitle.length >= MIN_ECHO_LENGTH && normalizedPrompt.startsWith(trimmedTitle);
};

/** 组装成“给这条消息起标题”的请求，避免模型把它当对话续写 */
const titleUserContent = (prompt: string): string =>
  `Give a title for the following user message:\n${prompt.slice(0, 2_000)}`;

interface TitleAttempt {
  text: string;
  usage?: UsageSummary;
  errorCode?: string;
}

/**
 * 只对瞬时错误重试：429 与 5xx；认证、参数等 4xx 不再重试（与 Provider 重试策略一致）。
 */
const isRetryableTitleError = (code: string): boolean => /HTTP_(429|5\d\d)$/.test(code);

/**
 * 单次标题请求；收集文本与 usage，模型报错时记录错误码。
 */
const runTitleAttempt = async (
  provider: ChatProvider,
  model: string,
  prompt: string,
  system: string,
  extraParams: Record<string, unknown> | undefined,
  signal: AbortSignal
): Promise<TitleAttempt> => {
  let text = '';
  let usage: UsageSummary | undefined;
  const stream: AsyncIterable<ProviderStreamEvent> = provider.stream({
    model,
    maxTokens: 64,
    temperature: 0,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: titleUserContent(prompt) }
    ],
    ...(extraParams ? { extraParams } : {}),
    signal
  });

  for await (const event of stream) {
    if (event.type === 'text-delta') text += event.text;
    if (event.type === 'usage') usage = event.usage;
    if (event.type === 'error') return { text, ...(usage ? { usage } : {}), errorCode: event.code };
  }
  return { text, ...(usage ? { usage } : {}) };
};

/**
 * 生成标题；复读 / 空 / 瞬时错误时用更严格的提示重试一次，始终返回可用标题。
 * 最终仍无效时回退为首行截断，而不是保留模型复读出的前缀。
 */
export const generateSessionTitle = async (
  provider: ChatProvider,
  model: string,
  prompt: string,
  extraParams?: Record<string, unknown>
): Promise<{ title: string; usage?: UsageSummary }> => {
  const fallback = fallbackTitle(prompt);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TITLE_TIMEOUT_MS);

  try {
    const first = await runTitleAttempt(
      provider,
      model,
      prompt,
      TITLE_SYSTEM_PROMPT,
      extraParams,
      controller.signal
    );
    let usage = first.usage;
    // 报错时丢弃可能残缺的文本；仅在无错误时才评估是否为复读
    let title = first.errorCode ? '' : sanitizeTitle(first.text);

    const invalid = !title || looksLikeEcho(title, prompt);
    const shouldRetry =
      !controller.signal.aborted &&
      ((first.errorCode === undefined && invalid) ||
        (first.errorCode !== undefined && isRetryableTitleError(first.errorCode)));

    if (shouldRetry) {
      const retry = await runTitleAttempt(
        provider,
        model,
        prompt,
        RETRY_SYSTEM_PROMPT,
        extraParams,
        controller.signal
      );
      usage = retry.usage ?? usage;
      const retried = retry.errorCode ? '' : sanitizeTitle(retry.text);
      // 仍复读或为空则放弃，交给更干净的首行兜底
      title = retried && !looksLikeEcho(retried, prompt) ? retried : '';
    }

    return { title: title || fallback, ...(usage ? { usage } : {}) };
  } catch {
    return { title: fallback };
  } finally {
    clearTimeout(timer);
  }
};
