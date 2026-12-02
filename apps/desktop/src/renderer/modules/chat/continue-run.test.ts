/**
 * 「继续」入口判定：步数上限 / 输出上限 / 空响应 / 模型网络中断失败、未运行且已配置模型时提供。
 */
import { describe, expect, it } from 'vitest';
import type { ChatMessageView, ChatProjection } from './types';
import {
  continueHintFor,
  continueMessageFor,
  continuePromptFor,
  shouldOfferContinue
} from './continue-run';

const base: ChatProjection = {
  messages: [],
  approvals: [],
  askUsers: [],
  usage: { inputTokens: 0, outputTokens: 0, cost: 0 },
  running: false,
  status: 'interrupted',
  errorCode: 'RUN_MAX_STEPS'
};

describe('shouldOfferContinue', () => {
  it('offers continue for a max-steps failure with a model available', () => {
    expect(shouldOfferContinue(base, { running: false, hasModel: true })).toBe(true);
  });

  it('hides while running', () => {
    expect(shouldOfferContinue(base, { running: true, hasModel: true })).toBe(false);
  });

  it('hides when no model is configured', () => {
    expect(shouldOfferContinue(base, { running: false, hasModel: false })).toBe(false);
  });

  it('offers continue for an output-limit failure (interrupted status)', () => {
    expect(
      shouldOfferContinue(
        { ...base, status: 'interrupted', errorCode: 'AGENT_OUTPUT_LIMIT' },
        { running: false, hasModel: true }
      )
    ).toBe(true);
  });

  it('hides for an external interruption without a recoverable code', () => {
    const external: ChatProjection = { ...base };
    delete external.errorCode;
    expect(
      shouldOfferContinue(
        { ...external, status: 'interrupted' },
        { running: false, hasModel: true }
      )
    ).toBe(false);
  });

  it('offers continue for transient provider stream/timeout failures', () => {
    expect(
      shouldOfferContinue(
        { ...base, status: 'interrupted', errorCode: 'PROVIDER_STREAM_FAILED' },
        { running: false, hasModel: true }
      )
    ).toBe(true);
    expect(
      shouldOfferContinue(
        { ...base, status: 'interrupted', errorCode: 'PROVIDER_TIMEOUT' },
        { running: false, hasModel: true }
      )
    ).toBe(true);
  });

  it('hides for other failure codes', () => {
    expect(
      shouldOfferContinue(
        { ...base, errorCode: 'PROVIDER_HTTP_401' },
        { running: false, hasModel: true }
      )
    ).toBe(false);
  });

  it('hides when the run did not fail', () => {
    expect(
      shouldOfferContinue({ ...base, status: 'completed' }, { running: false, hasModel: true })
    ).toBe(false);
  });
});

const userMessage = (content: string): ChatMessageView => ({
  id: `u-${content}`,
  role: 'user',
  content,
  toolCalls: [],
  createdAt: 0
});

const assistantMessage = (content: string): ChatMessageView => ({
  id: `a-${content}`,
  role: 'assistant',
  content,
  toolCalls: [],
  createdAt: 0
});

describe('continuePromptFor', () => {
  it('follows Chinese conversation regardless of UI locale', () => {
    expect(continuePromptFor([userMessage('帮我回填订单')])).toBe('继续');
  });

  it('uses English for an English conversation', () => {
    expect(continuePromptFor([userMessage('please continue the task')])).toBe('Continue');
  });

  it('uses the latest user message', () => {
    expect(
      continuePromptFor([
        userMessage('帮我回填订单'),
        assistantMessage('好的'),
        userMessage('run the tests please')
      ])
    ).toBe('Continue');
  });

  it('defaults to English without a user message', () => {
    expect(continuePromptFor([])).toBe('Continue');
  });
});

describe('continueHintFor', () => {
  it('maps step limit to the max-steps hint', () => {
    expect(continueHintFor('RUN_MAX_STEPS')).toBe('chat.maxStepsContinueHint');
  });

  it('maps output-limit and empty-response to the generic paused hint', () => {
    expect(continueHintFor('AGENT_OUTPUT_LIMIT')).toBe('chat.continuePausedHint');
    expect(continueHintFor('AGENT_EMPTY_RESPONSE')).toBe('chat.continuePausedHint');
  });

  it('maps transient provider failures to their dedicated hints', () => {
    expect(continueHintFor('PROVIDER_STREAM_FAILED')).toBe('chat.streamFailedContinueHint');
    expect(continueHintFor('PROVIDER_TIMEOUT')).toBe('chat.timeoutContinueHint');
  });

  it('falls back to the max-steps hint for a missing/unknown code', () => {
    expect(continueHintFor(undefined)).toBe('chat.maxStepsContinueHint');
    expect(continueHintFor('UNKNOWN_CODE')).toBe('chat.maxStepsContinueHint');
  });
});

describe('continueMessageFor', () => {
  it('sends a plain continue for a max-steps failure', () => {
    expect(continueMessageFor({ ...base, messages: [userMessage('帮我')] })).toBe('继续');
    expect(continueMessageFor({ ...base, messages: [userMessage('help')] })).toBe('Continue');
  });
});
