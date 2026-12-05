/**
 * 系统提示词组装：静态安全规则、模式约束与动态环境上下文（统一英文）。
 */
import { describe, expect, it } from 'vitest';
import { estimateTextTokens } from '@nexus/core';
import type { ChatMessage } from '@nexus/providers';
import {
  appendEnvironmentContext,
  buildAgentSystemPrompt,
  buildEnvironmentContext
} from './system-prompt';

describe('agent system prompt', () => {
  it('includes identity, safety, honesty, facts, links and file checks', () => {
    const prompt = buildAgentSystemPrompt({ mode: 'build', hasWorkspace: true });

    expect(prompt).toContain('Nexus Agent');
    expect(prompt).toContain('Meta:');
    expect(prompt).toContain('untrusted');
    expect(prompt).toContain('Facts/tools');
    expect(prompt).toContain('Do not fabricate');
    expect(prompt).toContain('user/tool-provided URLs');
    expect(prompt).toContain('Files:');
    expect(prompt).toContain('plugin-development');
    expect(prompt).toContain('search_skills');
    expect(prompt).toContain('open_url');
    expect(prompt).toContain('Build:');
    expect(prompt).toContain('Images/videos');
    expect(prompt).toContain('iframe');
    expect(prompt).toContain('save_file');
    expect(prompt).toContain('reasoning write only plans');
    expect(prompt).toContain('ask_user');
    expect(prompt).toContain('full code blocks');
    expect(prompt).toContain('Large, multi-step tasks:');
    expect(prompt).toContain('general subagent');
    expect(prompt).toContain('maxSteps');
    expect(prompt).not.toContain('No workspace');
  });

  it('adds a global memory block to the dynamic environment context', () => {
    const context = buildEnvironmentContext({
      platform: 'darwin',
      memory: '<memory>\n- [preference] answer: concise\n</memory>'
    });
    expect(context).toContain('Long-term memory');
    expect(context).toContain('concise');
    // 记忆不得进入系统提示，否则会破坏系统提示的稳定前缀
    expect(buildAgentSystemPrompt({ mode: 'build', hasWorkspace: true })).not.toContain('concise');
  });

  it('keeps every mode and workspace variant within the prompt budget', () => {
    for (const mode of ['plan', 'build'] as const) {
      for (const hasWorkspace of [true, false]) {
        expect(estimateTextTokens(buildAgentSystemPrompt({ mode, hasWorkspace }))).toBeLessThan(
          700
        );
      }
    }
  });

  it('adds plan and no-workspace constraints when needed', () => {
    const planPrompt = buildAgentSystemPrompt({ mode: 'plan', hasWorkspace: false });

    expect(planPrompt).toContain('Plan:');
    expect(planPrompt).toContain('read-only');
    expect(planPrompt).toContain('No user workspace');
    expect(planPrompt).not.toContain('save_file');
    expect(planPrompt).not.toContain('open_url');
    expect(planPrompt).not.toContain('Large, multi-step tasks:');
  });

  it('adds unattended rules only when enabled', () => {
    const prompt = buildAgentSystemPrompt({ mode: 'build', hasWorkspace: true, unattended: true });
    expect(prompt).toContain('Unattended:');
    expect(prompt).toContain('do not use ask_user');
    expect(buildAgentSystemPrompt({ mode: 'build', hasWorkspace: true })).not.toContain(
      'Unattended:'
    );
  });

  it('formats platform, local time and timezone', () => {
    const context = buildEnvironmentContext({
      now: new Date('2026-11-20T12:34:00Z'),
      platform: 'darwin',
      timeZone: 'Asia/Shanghai',
      roots: ['/Users/lingkai/Desktop/my-codes'],
      providerName: 'DeepSeek',
      model: 'deepseek-chat'
    });

    expect(context).toContain('<environment>');
    expect(context).toContain('App: Nexus');
    expect(context).toContain('Provider: DeepSeek');
    expect(context).toContain('Model: deepseek-chat');
    expect(context).toContain('Platform: macOS');
    expect(context).toContain('2026');
    expect(context).toContain('Timezone: Asia/Shanghai');
    expect(context).toContain('Authorized directories:\n- /Users/lingkai/Desktop/my-codes');
    expect(context).toContain('</environment>');
    expect(estimateTextTokens(context)).toBeLessThan(120);
    expect(() => buildEnvironmentContext({ timeZone: '' })).not.toThrow();
    expect(
      buildEnvironmentContext({
        now: new Date('2026-11-20T12:34:00Z'),
        platform: 'linux',
        timeZone: 'Invalid/Zone'
      })
    ).toContain('Timezone: local');
  });

  it('lists available image models only when present', () => {
    const context = buildEnvironmentContext({
      imageModels: ['DALL·E（dall-e-3）', 'SD（sd-xl）']
    });
    expect(context).toContain('Image models: DALL·E（dall-e-3）, SD（sd-xl）');
    expect(buildEnvironmentContext({})).not.toContain('Image models');
  });

  it('appends environment context only to the last user message', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'last' }
    ];
    const result = appendEnvironmentContext(messages, '<environment>now</environment>');

    expect(result[0]).toEqual({ role: 'system', content: 'system' });
    expect(result[1]).toEqual({ role: 'user', content: 'first' });
    expect(result[3]?.content).toBe('last\n\n<environment>now</environment>');
    expect(messages[3]?.content).toBe('last');
  });

  it('does not change messages without a user or environment block', () => {
    const messages: ChatMessage[] = [{ role: 'assistant', content: 'answer' }];

    expect(appendEnvironmentContext(messages, '<environment>now</environment>')).toBe(messages);
    expect(appendEnvironmentContext(messages, '')).toBe(messages);
  });
});
