/**
 * Agent 循环测试：工具调用、结果回填、失败回填与最大步骤。
 */

import type { NexusEvent } from '@nexus/shared';
import { MockProvider, type ChatProvider, type ProviderRequest } from '@nexus/providers';
import { describe, expect, it, vi } from 'vitest';
import { AgentLoop } from './agent-loop';
import { EventBus } from './event-bus';
import { PermissionGateway } from './permissions';

const writeTool = {
  name: 'write_file',
  description: '写入文件',
  inputSchema: {},
  permission: 'write' as const,
  requiresApproval: true
};

const readTool = {
  name: 'read_file',
  description: '读取文件',
  inputSchema: {},
  permission: 'read' as const,
  requiresApproval: false
};

const eventTypes = [
  'run.started',
  'run.completed',
  'run.failed',
  'run.cancelled',
  'message.delta',
  'message.completed',
  'message.superseded',
  'tool.requested',
  'tool.completed',
  'tool.failed',
  'usage.recorded',
  'approval.requested',
  'approval.resolved',
  'approval.auto_approved',
  'context.compacted',
  'checkpoint.created',
  'checkpoint.restored'
] as const;

const createCollector = () => {
  const events: NexusEvent[] = [];
  const bus = new EventBus(() => undefined);
  for (const type of eventTypes) {
    bus.subscribe(type, (event) => events.push(event));
  }
  return { bus, events };
};

describe('AgentLoop', () => {
  it('executes tools and continues until the model stops', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      {
        text: '我先读取文件',
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: 'a.txt' } }],
        finishReason: 'tool_calls'
      },
      { text: '文件内容是 hello', finishReason: 'stop' }
    ]);
    const executeTool = vi.fn().mockResolvedValue({ ok: true, output: 'hello' });

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      runId: 'run-1',
      messages: [{ role: 'user', content: '读取 a.txt' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      executeTool,
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.steps).toBe(2);
    expect(result.toolCalls).toBe(1);
    expect(result.finishReason).toBe('stop');
    expect(result.messages).toHaveLength(4);
    expect(result.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: '文件内容是 hello'
    });
    expect(
      result.messages.some((message) => message.role === 'tool' && message.content === 'hello')
    ).toBe(true);
    expect(events.map((event) => event.type)).toEqual([
      'run.started',
      'message.delta',
      'message.completed',
      'tool.requested',
      'tool.completed',
      'message.delta',
      'message.completed',
      'run.completed'
    ]);
  });

  it('emits text deltas with the same message id as the completed message', async () => {
    const { bus, events } = createCollector();
    const provider: ChatProvider = {
      capabilities: { streaming: true, toolCalling: false, vision: false, reasoning: false },
      async *stream() {
        yield { type: 'text-delta', text: '你' };
        yield { type: 'text-delta', text: '好' };
        yield { type: 'finish', reason: 'stop' };
      }
    };
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '打招呼' }],
      eventBus: bus
    });

    await loop.run();

    const deltas = events.filter(
      (event): event is NexusEvent<'message.delta'> => event.type === 'message.delta'
    );
    const completed = events.find(
      (event): event is NexusEvent<'message.completed'> => event.type === 'message.completed'
    );
    expect(deltas).toHaveLength(2);
    expect(completed?.type).toBe('message.completed');
    expect(deltas.every((event) => event.payload.messageId === completed?.payload.messageId)).toBe(
      true
    );
    expect(completed?.payload.content).toBe('你好');
  });

  it('collects structured reasoning blocks into the completed message', async () => {
    const { bus, events } = createCollector();
    const provider: ChatProvider = {
      capabilities: { streaming: true, toolCalling: false, vision: false, reasoning: true },
      async *stream() {
        yield { type: 'reasoning-delta', text: '思考' };
        yield { type: 'reasoning-block', block: { text: '思考', signature: 'sig-1' } };
        yield { type: 'text-delta', text: '答' };
        yield { type: 'finish', reason: 'stop' };
      }
    };
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '问题' }],
      eventBus: bus
    });

    const result = await loop.run();

    const completed = events.find(
      (event): event is NexusEvent<'message.completed'> => event.type === 'message.completed'
    );
    expect(completed?.payload.reasoningBlocks).toEqual([{ text: '思考', signature: 'sig-1' }]);
    expect(result.messages.at(-1)?.reasoningBlocks).toEqual([
      { text: '思考', signature: 'sig-1' }
    ]);
  });

  it('feeds tool failures back to the model', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: 'missing.txt' } }],
        finishReason: 'tool_calls'
      },
      { text: '文件不存在', finishReason: 'stop' }
    ]);
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '读取文件' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      executeTool: async () => ({
        ok: false,
        output: '',
        error: { code: 'FILE_NOT_FOUND', message: '文件不存在' }
      }),
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('stop');
    expect(result.messages.some((message) => message.role === 'tool')).toBe(true);
    expect(events.some((event) => event.type === 'tool.failed')).toBe(true);
  });

  it('reports cancellation when aborted mid-stream', async () => {
    const { bus, events } = createCollector();
    const controller = new AbortController();
    const provider: ChatProvider = {
      capabilities: {
        streaming: true,
        toolCalling: false,
        vision: true,
        reasoning: false
      },
      async *stream(request) {
        yield { type: 'text-delta', text: 'partial' };
        await new Promise<void>((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
    };

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '停止' }],
      eventBus: bus,
      signal: controller.signal
    });

    setTimeout(() => controller.abort(), 0);
    const result = await loop.run();

    expect(result.finishReason).toBe('aborted');
    expect(events.some((event) => event.type === 'run.cancelled')).toBe(true);
    expect(events.some((event) => event.type === 'run.failed')).toBe(false);
  });

  it('denies tools when permission is missing', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: {} }],
        finishReason: 'tool_calls'
      }
    ]);
    const executeTool = vi.fn();

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '读取文件' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway([]),
      executeTool,
      eventBus: bus
    });

    await loop.run();

    expect(executeTool).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === 'tool.failed')).toBe(true);
  });

  it('requests and resolves approval before executing a tool', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      {
        toolCalls: [{ id: 'call-1', name: 'write_file', arguments: { path: 'a.txt' } }],
        finishReason: 'tool_calls'
      },
      { text: '写入完成', finishReason: 'stop' }
    ]);
    const executeTool = vi.fn().mockResolvedValue({ ok: true, output: 'written' });
    const approveTool = vi.fn().mockResolvedValue(true);

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '写文件' }],
      tools: [writeTool],
      permissionGateway: new PermissionGateway(['write']),
      approveTool,
      executeTool,
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.messages.find((message) => message.role === 'tool')?.approvalStatus).toBe(
      'approved'
    );
    expect(approveTool).toHaveBeenCalledTimes(1);
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.type === 'approval.requested')).toBe(true);
    expect(events.some((event) => event.type === 'approval.resolved')).toBe(true);
  });

  it('records automatic approval without requesting user approval', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      {
        toolCalls: [{ id: 'call-auto', name: 'write_file', arguments: { path: 'a.txt' } }],
        finishReason: 'tool_calls'
      },
      { text: '完成', finishReason: 'stop' }
    ]);
    const executeTool = vi.fn().mockResolvedValue({ ok: true, output: 'written' });
    const approveTool = vi.fn().mockResolvedValue(true);

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '写文件' }],
      tools: [writeTool],
      permissionGateway: new PermissionGateway(['write']),
      autoApprove: () => true,
      approveTool,
      executeTool,
      eventBus: bus
    });

    await loop.run();

    expect(approveTool).not.toHaveBeenCalled();
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.type === 'approval.auto_approved')).toBe(true);
    expect(events.some((event) => event.type === 'approval.requested')).toBe(false);
  });

  it('prepares context before each model call and records compacted usage', async () => {
    const { bus, events } = createCollector();
    const requests: ProviderRequest[] = [];
    const provider: ChatProvider = {
      capabilities: { streaming: true, toolCalling: false, vision: true, reasoning: false },
      async *stream(request) {
        requests.push(request);
        yield { type: 'finish', reason: 'stop' };
      }
    };
    const prepareContext = vi.fn().mockResolvedValue({
      messages: [{ role: 'user', content: '压缩后的上下文' }],
      compacted: true,
      beforeTokens: 1000,
      afterTokens: 100,
      strategies: ['summarized'],
      summaryRef: 'artifact-1',
      usage: { inputTokens: 20, outputTokens: 10 }
    });

    const loop = new AgentLoop({
      provider,
      providerName: 'mock-provider',
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '很长的历史' }],
      prepareContext,
      eventBus: bus
    });

    await loop.run();

    expect(requests[0]?.messages).toEqual([{ role: 'user', content: '压缩后的上下文' }]);
    expect(events.some((event) => event.type === 'context.compacted')).toBe(true);
    expect(events.some((event) => event.type === 'usage.recorded')).toBe(true);
  });

  it('passes the previous real usage to the context preparer for calibration', async () => {
    const calls: Array<number | undefined> = [];
    const provider = new MockProvider([
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: 'a.txt' } }],
        usage: { inputTokens: 1234, outputTokens: 10 },
        finishReason: 'tool_calls'
      },
      { text: '完成', finishReason: 'stop' }
    ]);

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '任务' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      executeTool: async () => ({ ok: true, output: 'ok' }),
      prepareContext: async (messages, actualInputTokens) => {
        calls.push(actualInputTokens);
        return { messages };
      }
    });

    await loop.run();

    // 第一步还没有真实 usage；第二步应拿到上一步 provider 返回的输入 token
    expect(calls[0]).toBeUndefined();
    expect(calls[1]).toBe(1234);
  });

  it('stops repeated identical tool calls to avoid no progress', async () => {
    const executeTool = vi.fn(async () => ({ ok: true, output: 'ok' }));
    const call = (id: string) => ({
      id,
      name: 'read_file',
      arguments: { path: 'a.txt' }
    });
    const provider = new MockProvider([
      { toolCalls: [call('c1')], finishReason: 'tool_calls' },
      { toolCalls: [call('c2')], finishReason: 'tool_calls' },
      { toolCalls: [call('c3')], finishReason: 'tool_calls' },
      { toolCalls: [call('c4')], finishReason: 'tool_calls' },
      { toolCalls: [call('c5')], finishReason: 'tool_calls' },
      { toolCalls: [call('c6')], finishReason: 'tool_calls' },
      { toolCalls: [call('c7')], finishReason: 'tool_calls' },
      { text: '完成', finishReason: 'stop' }
    ]);
    const { bus, events } = createCollector();
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '任务' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      executeTool,
      eventBus: bus
    });

    const result = await loop.run();

    // 前 6 次执行且结果相同；第 7 次在写入前终止
    expect(executeTool).toHaveBeenCalledTimes(6);
    expect(result.finishReason).toBe('no_progress');
    expect(events.find((event) => event.type === 'tool.failed')?.payload).toMatchObject({
      error: { code: 'AGENT_NO_PROGRESS' }
    });
    expect(events.find((event) => event.type === 'run.failed')?.payload).toMatchObject({
      error: { code: 'AGENT_NO_PROGRESS' }
    });
  });

  it('does not stop repeated calls whose output keeps changing', async () => {
    let polls = 0;
    const executeTool = vi.fn(async () => ({ ok: true, output: `poll-${(polls += 1)}` }));
    const call = (id: string) => ({
      id,
      name: 'read_file',
      arguments: { path: 'a.txt' }
    });
    const provider = new MockProvider([
      { toolCalls: [call('c1')], finishReason: 'tool_calls' },
      { toolCalls: [call('c2')], finishReason: 'tool_calls' },
      { toolCalls: [call('c3')], finishReason: 'tool_calls' },
      { toolCalls: [call('c4')], finishReason: 'tool_calls' },
      { toolCalls: [call('c5')], finishReason: 'tool_calls' },
      { toolCalls: [call('c6')], finishReason: 'tool_calls' },
      { toolCalls: [call('c7')], finishReason: 'tool_calls' },
      { text: '完成', finishReason: 'stop' }
    ]);
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '任务' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      executeTool
    });

    const result = await loop.run();

    // 结果在变化，视为仍有进展，不触发无进展终止
    expect(executeTool).toHaveBeenCalledTimes(7);
    expect(result.finishReason).toBe('stop');
  });

  it('fails the run when context preparation fails', async () => {
    const { bus, events } = createCollector();
    const loop = new AgentLoop({
      provider: new MockProvider([{ text: '不会执行', finishReason: 'stop' }]),
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '任务' }],
      prepareContext: async () => {
        throw new Error('预算不足');
      },
      eventBus: bus
    });

    await expect(loop.run()).rejects.toThrow('预算不足');
    expect(events.some((event) => event.type === 'run.failed')).toBe(true);
  });

  it('keeps reasoning below the default budget without aborting', async () => {
    const loop = new AgentLoop({
      provider: new MockProvider([
        { reasoning: 'x'.repeat(10_000), text: '完成', finishReason: 'stop' }
      ]),
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '回答' }]
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('stop');
    expect(result.messages.at(-1)?.content).toBe('完成');
  });

  it('forces a tool call after the reasoning budget is exceeded', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      { reasoning: 'x'.repeat(5_000), finishReason: 'stop' },
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: 'a.txt' } }],
        finishReason: 'tool_calls'
      },
      { text: '读取完成', finishReason: 'stop' }
    ]);
    const executeTool = vi.fn().mockResolvedValue({ ok: true, output: 'hello' });
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '读取 a.txt' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      executeTool,
      reasoningBudgetChars: 100,
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('stop');
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(
      result.messages.some(
        (message) =>
          (message.role === 'system' && message.content.includes('thinking')) ||
          message.content.includes('思考')
      )
    ).toBe(true);
    expect(events.some((event) => event.type === 'run.failed')).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'message.superseded',
        payload: { messageId: expect.any(String), reason: 'reasoning_limit' }
      })
    );
  });

  it('omits local file/command tools from the correction prompt when unavailable', async () => {
    const loop = new AgentLoop({
      provider: new MockProvider([
        { reasoning: 'x'.repeat(5_000), finishReason: 'stop' },
        { text: '好的', finishReason: 'stop' }
      ]),
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '生成页面' }],
      reasoningBudgetChars: 100,
      canUseLocalMutationTools: false
    });

    const result = await loop.run();

    const correction = result.messages.find(
      (message) => message.role === 'system' && message.content.includes('触及预算')
    );
    expect(correction?.content).toContain('save_file');
    expect(correction?.content).not.toContain('write_file');
  });

  it('fails when the model keeps drafting in reasoning after two corrections', async () => {
    const { bus, events } = createCollector();
    const loop = new AgentLoop({
      provider: new MockProvider([
        { reasoning: 'x'.repeat(5_000), finishReason: 'stop' },
        { reasoning: 'y'.repeat(5_000), finishReason: 'stop' },
        { reasoning: 'z'.repeat(5_000), finishReason: 'stop' }
      ]),
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '生成页面' }],
      reasoningBudgetChars: 100,
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('failed');
    const failure = events.find((event) => event.type === 'run.failed');
    expect(failure?.payload).toMatchObject({
      error: { code: 'AGENT_REASONING_LIMIT' }
    });
    expect(events.some((event) => event.type === 'run.completed')).toBe(false);
  });

  it('denies a tool via preAuthorize before requesting approval', async () => {
    const { bus, events } = createCollector();
    const approveTool = vi.fn().mockResolvedValue(true);
    const provider = new MockProvider([
      { toolCalls: [{ id: 'call-1', name: 'write_file', arguments: {} }], finishReason: 'tool_calls' }
    ]);
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '写文件' }],
      tools: [writeTool],
      permissionGateway: new PermissionGateway(['write']),
      approveTool,
      preAuthorize: (call) =>
        call.name === 'write_file' ? { code: 'SKILL_REQUIRED', message: '先读技能' } : undefined,
      executeTool: async () => ({ ok: true, output: 'ok' }),
      eventBus: bus
    });

    await loop.run();

    expect(approveTool).not.toHaveBeenCalled();
    expect(events.some((event) => event.type === 'approval.requested')).toBe(false);
    const failure = events.find((event) => event.type === 'tool.failed');
    expect(failure?.payload).toMatchObject({ error: { code: 'SKILL_REQUIRED' } });
  });

  it('fails instead of silently ending when the model only emits reasoning', async () => {
    const { bus, events } = createCollector();
    const loop = new AgentLoop({
      provider: new MockProvider([
        { reasoning: '我需要在思考里写完整实现，但现在没有输出。', finishReason: 'stop' }
      ]),
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '生成一个页面' }],
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('failed');
    const failure = events.find((event) => event.type === 'run.failed');
    expect(failure?.payload).toMatchObject({
      error: { code: 'AGENT_EMPTY_RESPONSE', message: expect.stringContaining('未生成有效回复') }
    });
    expect(events.some((event) => event.type === 'run.completed')).toBe(false);
  });

  it('fails when output is truncated even if partial text exists', async () => {
    const { bus, events } = createCollector();
    const loop = new AgentLoop({
      provider: new MockProvider([{ text: '还没写完', finishReason: 'length' }]),
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '写一个长页面' }],
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('failed');
    const failure = events.find((event) => event.type === 'run.failed');
    expect(failure?.payload).toMatchObject({
      error: { code: 'AGENT_OUTPUT_LIMIT', message: expect.stringContaining('输出达到上限') }
    });
    expect(events.some((event) => event.type === 'run.completed')).toBe(false);
  });

  it('stops at max steps', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: {} }],
        finishReason: 'tool_calls'
      }
    ]);

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '循环' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      maxSteps: 1,
      executeTool: async () => ({ ok: true, output: 'ok' }),
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('max_steps');
    const failure = events.find((event) => event.type === 'run.failed');
    expect(failure?.payload).toMatchObject({
      error: {
        code: 'RUN_MAX_STEPS',
        message: expect.stringContaining('已达到最大执行步骤')
      }
    });
  });

  it('injects the final instruction and withholds tools on the last allowed step', async () => {
    const { bus, events } = createCollector();
    const inner = new MockProvider([
      { toolCalls: [{ id: 'call-1', name: 'read_file', arguments: {} }], finishReason: 'tool_calls' },
      { text: '最终结论', finishReason: 'stop' }
    ]);
    const requests: ProviderRequest[] = [];
    const provider: ChatProvider = {
      capabilities: inner.capabilities,
      stream: (request) => {
        requests.push(request);
        return inner.stream(request);
      }
    };

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '循环' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      maxSteps: 2,
      finalStepInstruction: '请立即总结',
      executeTool: async () => ({ ok: true, output: 'ok' }),
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('stop');
    expect(requests[0]?.tools).toHaveLength(1);
    // 最后一步撤下工具，迫使模型直接产出结论
    expect(requests[1]?.tools).toBeUndefined();
    // 收尾指令追加到最后一条消息末尾（非 system），避免破坏 prompt cache
    const finalMessages = requests[1]?.messages ?? [];
    expect(finalMessages.some((message) => message.content.includes('请立即总结'))).toBe(true);
    expect(
      finalMessages.some((message) => message.role === 'system' && message.content === '请立即总结')
    ).toBe(false);
    expect(events.some((event) => event.type === 'run.failed')).toBe(false);
    expect(events.some((event) => event.type === 'run.completed')).toBe(true);
  });

  it('fails with a reasoning limit on the forced final step instead of max steps', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([
      { toolCalls: [{ id: 'call-1', name: 'read_file', arguments: {} }], finishReason: 'tool_calls' },
      { reasoning: 'x'.repeat(50), finishReason: 'stop' }
    ]);

    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '循环' }],
      tools: [readTool],
      permissionGateway: new PermissionGateway(['read']),
      maxSteps: 2,
      finalStepInstruction: '请立即总结',
      reasoningBudgetChars: 10,
      executeTool: async () => ({ ok: true, output: 'ok' }),
      eventBus: bus
    });

    const result = await loop.run();

    expect(result.finishReason).toBe('failed');
    const failure = events.find((event) => event.type === 'run.failed');
    expect(failure?.payload).toMatchObject({
      error: { code: 'AGENT_REASONING_LIMIT' }
    });
    expect(events.some((event) => event.type === 'run.completed')).toBe(false);
  });

  it('records a non-negative duration on message.completed', async () => {
    const { bus, events } = createCollector();
    const provider = new MockProvider([{ text: '你好', finishReason: 'stop' }]);
    const loop = new AgentLoop({
      provider,
      model: 'mock-model',
      sessionId: 'session-1',
      messages: [{ role: 'user', content: '打招呼' }],
      eventBus: bus
    });

    await loop.run();

    const completed = events.find(
      (event): event is NexusEvent<'message.completed'> => event.type === 'message.completed'
    );
    expect(completed?.payload).toMatchObject({ role: 'assistant', content: '你好' });
    expect(typeof completed?.payload.durationMs).toBe('number');
    expect(completed?.payload.durationMs).toBeGreaterThanOrEqual(0);
  });
});
