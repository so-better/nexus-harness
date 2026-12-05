/**
 * 自动标题测试：清洗、截断、复读检测、重试与异常兜底。
 */

import type { ChatProvider, ProviderStreamEvent } from '@nexus/providers';
import { describe, expect, it } from 'vitest';
import {
  fallbackTitle,
  generateSessionTitle,
  looksLikeEcho,
  resolveTitleSubject,
  sanitizeTitle
} from './session-title';

/** 按顺序返回给定响应的标题模型桩；每调用一次前进一格。 */
const providerFrom = (
  responses: Array<{ text?: string; errorCode?: string }>,
  counter?: { calls: number }
): ChatProvider => {
  let call = 0;
  return {
    capabilities: { streaming: true, toolCalling: false, vision: false, reasoning: false },
    async *stream(): AsyncIterable<ProviderStreamEvent> {
      const response = responses[Math.min(call, responses.length - 1)] ?? {};
      call += 1;
      if (counter) counter.calls += 1;
      if (response.errorCode) {
        yield { type: 'error', code: response.errorCode, message: 'boom' };
        return;
      }
      if (response.text) yield { type: 'text-delta', text: response.text };
      yield { type: 'finish', reason: 'stop' };
    }
  };
};

describe('session title helpers', () => {
  it('cleans markdown and quotes', () => {
    expect(sanitizeTitle('## “修复流式解析”')).toBe('修复流式解析');
  });

  it('truncates long titles', () => {
    expect(sanitizeTitle('a'.repeat(40))).toHaveLength(32);
  });

  it('falls back to the first prompt line', () => {
    expect(fallbackTitle('  修复 Provider 流式解析\n更多说明')).toBe('修复 Provider 流式解析');
  });
});

describe('looksLikeEcho', () => {
  it('detects a long prompt echoed back as a prefix', () => {
    const prompt = '我想做一个超炫酷的更长时间的启动动画，可以不用写 nexus，因为这是我自己做的';
    expect(looksLikeEcho(prompt.slice(0, 16), prompt)).toBe(true);
  });

  it('does not flag a genuine summary or a short message', () => {
    expect(looksLikeEcho('启动动画制作', '我想做一个超炫酷的更长时间的启动动画')).toBe(false);
    expect(looksLikeEcho('打开百度', '打开百度')).toBe(false);
  });
});

describe('resolveTitleSubject', () => {
  it('uses the trimmed raw prompt when there is no explicit skill', () => {
    expect(resolveTitleSubject('  修复流式解析  ', undefined, undefined)).toBe('修复流式解析');
  });

  it('drops the /skill-id prefix and keeps the following text', () => {
    expect(
      resolveTitleSubject(
        '/apple-design 做一个启动动画',
        { id: 'apple-design', prompt: '做一个启动动画' },
        'Apple Design'
      )
    ).toBe('做一个启动动画');
  });

  it('uses the skill name for a skill-only invocation', () => {
    expect(
      resolveTitleSubject('/apple-design', { id: 'apple-design', prompt: '' }, 'Apple Design')
    ).toBe('Apple Design');
  });

  it('keeps the raw text when the slash token is not a registered skill', () => {
    expect(resolveTitleSubject('/tmp foo bar', { id: 'tmp', prompt: 'foo bar' }, undefined)).toBe(
      '/tmp foo bar'
    );
  });
});

describe('generateSessionTitle', () => {
  const longPrompt = '我想做一个超炫酷的更长时间的启动动画，可以不用写 nexus，因为这是我自己做的';

  it('uses a concise model title', async () => {
    const provider = providerFrom([{ text: '启动动画制作' }]);
    const { title } = await generateSessionTitle(provider, 'mock', '帮我做一个新的启动动画');
    expect(title).toBe('启动动画制作');
  });

  it('retries with a stricter prompt when the model echoes the message', async () => {
    const provider = providerFrom([{ text: longPrompt }, { text: '超炫酷启动动画' }]);
    const { title } = await generateSessionTitle(provider, 'mock', longPrompt);
    expect(title).toBe('超炫酷启动动画');
  });

  it('falls back to the first line when every attempt echoes', async () => {
    const provider = providerFrom([{ text: longPrompt }, { text: longPrompt }]);
    const { title } = await generateSessionTitle(provider, 'mock', longPrompt);
    expect(title).toBe(fallbackTitle(longPrompt));
  });

  it('retries a transient error then falls back', async () => {
    const counter = { calls: 0 };
    const provider = providerFrom(
      [{ errorCode: 'PROVIDER_HTTP_500' }, { errorCode: 'PROVIDER_HTTP_500' }],
      counter
    );
    const { title } = await generateSessionTitle(provider, 'mock', '今天南京的天气');
    expect(title).toBe('今天南京的天气');
    expect(counter.calls).toBe(2);
  });

  it('does not retry a non-retryable error', async () => {
    const counter = { calls: 0 };
    const provider = providerFrom([{ errorCode: 'PROVIDER_HTTP_401' }], counter);
    const { title } = await generateSessionTitle(provider, 'mock', '今天南京的天气');
    expect(title).toBe('今天南京的天气');
    expect(counter.calls).toBe(1);
  });
});
