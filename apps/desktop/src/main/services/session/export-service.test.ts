/**
 * 会话导出内容测试：格式、脱敏与 HTML 转义。
 */

import { createNexusEvent } from '@nexus/core';
import type { NexusEvent } from '@shared/events';
import type { SessionSummary } from '@shared/ipc/contracts';
import { sessionMetadataExportSchema } from '@shared/ipc/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildSessionHtml,
  buildSessionMarkdown,
  buildSessionMetadataExport
} from './export-service';

const session: SessionSummary = {
  id: 'session-1',
  title: '导出测试',
  titleSource: 'user',
  pinned: false,
  status: 'completed',
  mode: 'build',
  approvalPolicy: 'ask',
  createdAt: 1,
  updatedAt: 2,
  lastActiveAt: 2
};

const events = [
  createNexusEvent({
    sessionId: 'session-1',
    runId: 'run-1',
    seq: 1,
    type: 'message.completed',
    payload: { messageId: 'm1', role: 'user', content: '请检查 key sk-1234567890123456' }
  }),
  createNexusEvent({
    sessionId: 'session-1',
    runId: 'run-1',
    seq: 2,
    type: 'tool.requested',
    payload: { toolCallId: 't1', name: 'run_command', input: { command: 'echo <hi>' } }
  })
] as NexusEvent[];

describe('session export', () => {
  it('builds markdown and redacts secrets', () => {
    const markdown = buildSessionMarkdown(session, events);
    expect(markdown).toContain('# 导出测试');
    expect(markdown).toContain('[REDACTED]');
    expect(markdown).not.toContain('sk-1234567890123456');
  });

  it('builds escaped standalone HTML', () => {
    const html = buildSessionHtml(session, events);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('&lt;hi&gt;');
    expect(html).not.toContain('<hi>');
  });

  it('includes approvals and usage while hiding superseded messages', () => {
    const extra = [
      createNexusEvent({
        sessionId: 'session-1',
        runId: 'run-1',
        seq: 3,
        type: 'message.completed',
        payload: { messageId: 'old', role: 'assistant', content: '旧回复' }
      }),
      createNexusEvent({
        sessionId: 'session-1',
        runId: 'run-1',
        seq: 4,
        type: 'message.superseded',
        payload: { messageId: 'old', reason: 'edited' }
      }),
      createNexusEvent({
        sessionId: 'session-1',
        runId: 'run-1',
        seq: 5,
        type: 'approval.requested',
        payload: { approvalId: 'a1', toolCallId: 't1', scope: 'run_command' }
      }),
      createNexusEvent({
        sessionId: 'session-1',
        runId: 'run-1',
        seq: 6,
        type: 'usage.recorded',
        payload: {
          provider: 'mock',
          model: 'mock',
          inputTokens: 10,
          outputTokens: 5,
          cost: 0.001
        }
      })
    ] as NexusEvent[];
    const markdown = buildSessionMarkdown(session, [...events, ...extra]);
    expect(markdown).toContain('审批请求');
    expect(markdown).toContain('输入 token：10');
    expect(markdown).not.toContain('旧回复');
  });

  it('excludes subagent events from the export body', () => {
    const childEvent = createNexusEvent({
      sessionId: 'session-1',
      runId: 'child-1',
      seq: 3,
      type: 'message.completed',
      parentToolCallId: 'task-1',
      payload: { messageId: 'child-1', role: 'assistant', content: '子代理内部内容' }
    });
    const markdown = buildSessionMarkdown(session, [...events, childEvent] as NexusEvent[]);

    expect(markdown).not.toContain('子代理内部内容');
  });

  it('builds a metadata JSON export without deltas and without redaction', () => {
    const withExtras = [
      ...events,
      createNexusEvent({
        sessionId: 'session-1',
        runId: 'run-1',
        seq: 3,
        type: 'message.delta',
        payload: { messageId: 'm2', text: 'partial' }
      }),
      createNexusEvent({
        sessionId: 'session-1',
        runId: 'run-1',
        seq: 4,
        type: 'usage.recorded',
        payload: { provider: 'mock', model: 'mock', inputTokens: 3, outputTokens: 2, cost: 0.0005 }
      })
    ] as NexusEvent[];

    const json = buildSessionMetadataExport(session, withExtras);
    const parsed = JSON.parse(json) as {
      kind: string;
      formatVersion: number;
      session: { title: string };
      usage: { inputTokens: number; outputTokens: number; cost: number };
      events: Array<{ type: string }>;
    };

    expect(parsed.kind).toBe('nexus.session-export');
    expect(parsed.formatVersion).toBe(1);
    expect(parsed.session.title).toBe('导出测试');
    expect(parsed.usage).toEqual({ inputTokens: 3, outputTokens: 2, cost: 0.0005 });
    expect(parsed.events.some((event) => event.type === 'message.delta')).toBe(false);
    // 元数据导出保持原始、不脱敏
    expect(json).toContain('sk-1234567890123456');
    expect(parsed.events.some((event) => event.type === 'tool.requested')).toBe(true);
    // 导出结果符合文档化的元数据契约
    expect(sessionMetadataExportSchema.safeParse(JSON.parse(json)).success).toBe(true);
  });
});
