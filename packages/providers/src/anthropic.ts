/**
 * Anthropic Messages API Provider：把 SSE 事件归一化为统一流式事件。
 */

import type { UsageSummary } from '@nexus/shared';
import { sanitizeProviderParams } from '@nexus/shared';
import {
  DEFAULT_STREAM_TIMEOUTS,
  providerTimeoutEvent,
  StreamWatchdog,
  type StreamTimeoutPhase
} from './stream-timeout';
import type {
  ChatMessage,
  ChatProvider,
  ProviderCapabilities,
  ProviderRequest,
  ProviderStreamEvent,
  ToolSchema
} from './types';

export interface AnthropicConfig {
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  capabilities?: Partial<ProviderCapabilities>;
  /** Anthropic 兼容端点：带 tools 时回传历史 thinking 内容（可按模型判断） */
  reasoningPassback?: boolean | ((model: string) => boolean);
  /** 无签名时也回传 thinking block（best-effort，可按模型判断） */
  reasoningAllowUnsigned?: boolean | ((model: string) => boolean);
  /** 提示缓存 TTL：默认 5 分钟；返回 '1h' 时延长稳定前缀缓存（按模型判断） */
  cacheTtl?: '5m' | '1h' | ((model: string) => '5m' | '1h');
  /** 连接超时（等待响应头）毫秒，默认 30s */
  connectTimeoutMs?: number;
  /** 首字节超时（等待首个流式分片）毫秒，默认 5min */
  firstByteTimeoutMs?: number;
  /** 流空闲超时（相邻分片最大间隔）毫秒，默认 2min */
  idleTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  streaming: true,
  toolCalling: true,
  vision: true,
  reasoning: true
};

const ANTHROPIC_VERSION = '2023-06-01';

interface AnthropicContentBlock {
  type: 'text' | 'tool_use' | 'tool_result' | 'image' | 'thinking';
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: string;
  source?: { type: 'base64'; media_type: string; data: string };
  cache_control?: { type: 'ephemeral' };
  thinking?: string;
  signature?: string;
}

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

interface AnthropicConversion {
  system: string;
  messages: AnthropicMessage[];
}

const endpoint = (baseUrl: string): string => {
  const base = baseUrl.replace(/\/+$/, '');
  return base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`;
};

/**
 * 把统一消息转换为 Anthropic system 与 messages；工具结果合并进 user 消息。
 */
export const toAnthropicMessages = (
  messages: readonly ChatMessage[],
  passReasoning = false,
  allowUnsigned = false
): AnthropicConversion => {
  const system: string[] = [];
  const result: AnthropicMessage[] = [];

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content.trim()) system.push(message.content);
      continue;
    }

    if (message.role === 'tool') {
      const block: AnthropicContentBlock = {
        type: 'tool_result',
        tool_use_id: message.toolCallId ?? '',
        content: message.content
      };
      const previous = result.at(-1);
      if (previous?.role === 'user' && Array.isArray(previous.content)) {
        previous.content.push(block);
      } else {
        result.push({ role: 'user', content: [block] });
      }
      continue;
    }

    if (message.images?.length) {
      const content: AnthropicContentBlock[] = [];
      if (message.content) content.push({ type: 'text', text: message.content });
      for (const image of message.images) {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: image.mimeType, data: image.data }
        });
      }
      // 回注的工具图片与工具结果同属一次 user 轮次：合并而非新起 user 消息（Anthropic 要求交替）
      const previous = result.at(-1);
      if (previous?.role === 'user' && message.role === 'user') {
        if (Array.isArray(previous.content)) previous.content.push(...content);
        else previous.content = [{ type: 'text', text: previous.content }, ...content];
      } else {
        result.push({ role: message.role, content });
      }
      continue;
    }

    if (
      message.role === 'assistant' &&
      (message.toolCalls?.length || (passReasoning && message.reasoning?.trim()))
    ) {
      const content: AnthropicContentBlock[] = [];
      // Anthropic 带工具时要求回传 thinking block；无签名可能 400，只有开启容错才回传
      if (passReasoning) {
        const blocks = message.reasoningBlocks?.length
          ? message.reasoningBlocks
          : message.reasoning?.trim()
            ? [{ text: message.reasoning }]
            : [];
        for (const block of blocks) {
          if (!block.text.trim()) continue;
          if (block.signature) {
            content.push({ type: 'thinking', thinking: block.text, signature: block.signature });
          } else if (allowUnsigned) {
            content.push({ type: 'thinking', thinking: block.text });
          }
        }
      }
      if (message.content) content.push({ type: 'text', text: message.content });
      for (const call of message.toolCalls ?? []) {
        content.push({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: call.arguments ?? {}
        });
      }
      result.push({ role: 'assistant', content });
      continue;
    }

    result.push({ role: message.role, content: message.content });
  }

  return { system: system.join('\n\n'), messages: result };
};

/**
 * 在最后一条 user 消息的最后一个内容块打 cache_control，让多步工具循环复用会话前缀缓存。
 */
const withMessageCacheBreakpoint = (
  messages: AnthropicMessage[],
  marker: { cache_control: { type: 'ephemeral'; ttl?: '1h' } }
): AnthropicMessage[] => {
  let index = -1;
  for (let cursor = messages.length - 1; cursor >= 0; cursor -= 1) {
    if (messages[cursor]?.role === 'user') {
      index = cursor;
      break;
    }
  }
  if (index < 0) return messages;

  const target = messages[index];
  if (!target) return messages;

  let content: AnthropicMessage['content'] | undefined;
  if (Array.isArray(target.content)) {
    if (target.content.length === 0) return messages;
    content = target.content.map((block, blockIndex) =>
      blockIndex === target.content.length - 1 ? { ...block, ...marker } : block
    );
  } else if (target.content) {
    content = [{ type: 'text', text: target.content, ...marker }];
  }
  if (content === undefined) return messages;

  return messages.map((message, messageIndex) =>
    messageIndex === index ? { ...target, content } : message
  );
};

const toAnthropicTool = (tool: ToolSchema): Record<string, unknown> => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.inputSchema
});

/**
 * 安全解析流式工具参数；非法 JSON 保留原始文本，交由工具层返回结构化错误。
 */
const parseToolArguments = (text: string): unknown => {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { __invalidArguments: text };
  }
};

/** 单次请求的归一化结果：成功、超时、取消或其它错误 */
type FetchOutcome =
  | { kind: 'ok'; response: Response }
  | { kind: 'timeout'; phase: StreamTimeoutPhase }
  | { kind: 'aborted' }
  | { kind: 'error'; error: unknown };

/** 处理完的请求结果：成功取到响应，或需短路（可选携带错误事件） */
type FetchSettlement =
  { kind: 'response'; response: Response } | { kind: 'stop'; event?: ProviderStreamEvent };

/**
 * Anthropic 原生流式实现；只依赖标准 fetch。
 */
export class AnthropicProvider implements ChatProvider {
  readonly capabilities: ProviderCapabilities;

  private readonly config: AnthropicConfig;

  constructor(config: AnthropicConfig) {
    this.config = config;
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...config.capabilities };
  }

  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    const fetchImpl = this.config.fetchImpl ?? fetch;
    const reasoningPassback =
      typeof this.config.reasoningPassback === 'function'
        ? this.config.reasoningPassback(request.model)
        : this.config.reasoningPassback === true;
    const reasoningAllowUnsigned =
      typeof this.config.reasoningAllowUnsigned === 'function'
        ? this.config.reasoningAllowUnsigned(request.model)
        : this.config.reasoningAllowUnsigned === true;
    const converted = toAnthropicMessages(
      request.messages,
      reasoningPassback,
      reasoningAllowUnsigned
    );
    const endpointUrl = endpoint(this.config.baseUrl);
    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': this.config.apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      ...this.config.headers
    };

    // 稳定前缀缓存：system、工具块与最后一条 user 消息加 ephemeral 断点；
    // 多步工具循环下，上一步的消息前缀可被下一步复用。
    const cacheTtl =
      typeof this.config.cacheTtl === 'function'
        ? this.config.cacheTtl(request.model)
        : (this.config.cacheTtl ?? '5m');
    const cacheMarker = {
      cache_control:
        cacheTtl === '1h'
          ? { type: 'ephemeral' as const, ttl: '1h' as const }
          : { type: 'ephemeral' as const }
    };
    const buildBody = (usePromptCache: boolean): string => {
      const tools = request.tools?.map((tool, index) => ({
        ...toAnthropicTool(tool),
        ...(usePromptCache && index === (request.tools?.length ?? 0) - 1
          ? { cache_control: cacheMarker.cache_control }
          : {})
      }));
      return JSON.stringify({
        model: request.model,
        max_tokens: request.maxTokens ?? 4096,
        stream: true,
        ...(converted.system
          ? {
              system: usePromptCache
                ? [
                    {
                      type: 'text',
                      text: converted.system,
                      cache_control: cacheMarker.cache_control
                    }
                  ]
                : converted.system
            }
          : {}),
        messages: usePromptCache
          ? withMessageCacheBreakpoint(converted.messages, cacheMarker)
          : converted.messages,
        ...(tools?.length ? { tools } : {}),
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...sanitizeProviderParams(request.extraParams)
      });
    };

    // 三阶段超时：连接、首字节、流空闲；任一超时或调用方取消都会中止底层 fetch 与读取
    const watchdog = new StreamWatchdog(request.signal);
    const connectTimeout = this.config.connectTimeoutMs ?? DEFAULT_STREAM_TIMEOUTS.connectMs;
    const firstByteTimeout = this.config.firstByteTimeoutMs ?? DEFAULT_STREAM_TIMEOUTS.firstByteMs;
    const idleTimeout = this.config.idleTimeoutMs ?? DEFAULT_STREAM_TIMEOUTS.idleMs;

    /** 单次请求；连接阶段超时或外部取消统一映射为结果，其它错误交由上层抛出 */
    const runFetch = async (usePromptCache: boolean): Promise<FetchOutcome> => {
      watchdog.arm(connectTimeout, 'connect');
      try {
        const response = await fetchImpl(endpointUrl, {
          method: 'POST',
          headers,
          body: buildBody(usePromptCache),
          signal: watchdog.controller.signal
        });
        return { kind: 'ok', response };
      } catch (error) {
        if (watchdog.timedOut) return { kind: 'timeout', phase: watchdog.timedOut };
        if (watchdog.aborted) return { kind: 'aborted' };
        return { kind: 'error', error };
      } finally {
        watchdog.clear();
      }
    };

    /** 把请求结果转为「继续用响应」或「短路」；超时/取消在短路前释放看门狗 */
    const settleFetch = (outcome: FetchOutcome): FetchSettlement => {
      if (outcome.kind === 'ok') return { kind: 'response', response: outcome.response };
      watchdog.dispose();
      if (outcome.kind === 'timeout') {
        return { kind: 'stop', event: providerTimeoutEvent(outcome.phase) };
      }
      if (outcome.kind === 'aborted') return { kind: 'stop' };
      throw outcome.error;
    };

    let settled = settleFetch(await runFetch(true));
    if (settled.kind === 'stop') {
      if (settled.event) yield settled.event;
      return;
    }
    let response = settled.response;

    if (!response.ok && (response.status === 400 || response.status === 422)) {
      const status = response.status;
      const detail = (await response.text().catch(() => '')).slice(0, 2000);
      // 只在错误明确指向 prompt cache 时才去掉 cache_control 重试，避免对无关 4xx 重复请求
      // 兼顾 1h 扩展缓存（错误常提及 extended-cache-ttl），不匹配无上下文的裸 ttl
      if (/cache[_ ]?control|prompt[ _]?cach|extended[_ -]?cache/i.test(detail)) {
        settled = settleFetch(await runFetch(false));
        if (settled.kind === 'stop') {
          if (settled.event) yield settled.event;
          return;
        }
        response = settled.response;
      } else {
        watchdog.dispose();
        yield {
          type: 'error',
          code: `PROVIDER_HTTP_${status}`,
          message: detail || `Model service returned HTTP ${status}`
        };
        return;
      }
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 2000);
      watchdog.dispose();
      yield {
        type: 'error',
        code: `PROVIDER_HTTP_${response.status}`,
        message: detail || `Model service returned HTTP ${response.status}`
      };
      return;
    }
    if (!response.body) {
      watchdog.dispose();
      yield {
        type: 'error',
        code: 'PROVIDER_EMPTY_BODY',
        message: 'Model service returned no streaming response'
      };
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const toolCalls = new Map<number, { id: string; name: string; argumentsText: string }>();
    // 按 content block 下标累积思考文本与签名，便于按块回传（Anthropic 交错思考）
    const thinkingBlocks = new Map<number, { text: string; signature: string }>();
    let buffer = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheWriteTokens = 0;
    let cacheReadTokens = 0;
    let finishReason = 'end_turn';
    let done = false;

    const processData = (payload: string): ProviderStreamEvent[] => {
      if (!payload || payload === '[DONE]') return [];
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        return [];
      }

      const events: ProviderStreamEvent[] = [];
      const type = data['type'];

      if (type === 'message_start') {
        const message = data['message'];
        if (message && typeof message === 'object') {
          const usage = (message as { usage?: Record<string, unknown> }).usage;
          if (usage) {
            const freshInput = Number(usage['input_tokens'] ?? 0);
            cacheWriteTokens = Number(usage['cache_creation_input_tokens'] ?? 0);
            cacheReadTokens = Number(usage['cache_read_input_tokens'] ?? 0);
            // inputTokens 维持总输入（含缓存），并单独记录缓存读写便于统计命中率
            inputTokens = freshInput + cacheWriteTokens + cacheReadTokens;
          }
        }
        return events;
      }

      if (type === 'content_block_start') {
        const index = Number(data['index'] ?? 0);
        const block = data['content_block'];
        if (
          block &&
          typeof block === 'object' &&
          (block as { type?: string }).type === 'tool_use'
        ) {
          const tool = block as { id?: string; name?: string };
          const entry = {
            id: tool.id ?? `tool_${index}`,
            name: tool.name ?? '',
            argumentsText: ''
          };
          toolCalls.set(index, entry);
          events.push({ type: 'tool-call-start', id: entry.id, name: entry.name });
        } else if (
          block &&
          typeof block === 'object' &&
          (block as { type?: string }).type === 'thinking'
        ) {
          thinkingBlocks.set(index, { text: '', signature: '' });
        }
        return events;
      }

      if (type === 'content_block_delta') {
        const index = Number(data['index'] ?? 0);
        const delta = data['delta'];
        if (!delta || typeof delta !== 'object') return events;
        const typed = delta as {
          type?: string;
          text?: string;
          partial_json?: string;
          thinking?: string;
          signature?: string;
        };
        if (typed.type === 'text_delta' && typed.text) {
          events.push({ type: 'text-delta', text: typed.text });
        } else if (typed.type === 'input_json_delta' && typed.partial_json) {
          const entry = toolCalls.get(index);
          if (entry) {
            entry.argumentsText += typed.partial_json;
            events.push({
              type: 'tool-call-delta',
              id: entry.id,
              argumentsDelta: typed.partial_json
            });
          }
        } else if (typed.type === 'thinking_delta' && typed.thinking) {
          const block = thinkingBlocks.get(index);
          if (block) block.text += typed.thinking;
          events.push({ type: 'reasoning-delta', text: typed.thinking });
        } else if (typed.type === 'signature_delta' && typed.signature) {
          const block = thinkingBlocks.get(index);
          if (block) block.signature += typed.signature;
        }
        return events;
      }

      if (type === 'content_block_stop') {
        const index = Number(data['index'] ?? 0);
        const thinking = thinkingBlocks.get(index);
        if (thinking) {
          thinkingBlocks.delete(index);
          if (thinking.text.trim()) {
            events.push({
              type: 'reasoning-block',
              block: {
                text: thinking.text,
                ...(thinking.signature ? { signature: thinking.signature } : {})
              }
            });
          }
        }
        const entry = toolCalls.get(index);
        if (entry) {
          events.push({
            type: 'tool-call-end',
            toolCall: {
              id: entry.id,
              name: entry.name,
              arguments: parseToolArguments(entry.argumentsText)
            }
          });
        }
        return events;
      }

      if (type === 'message_delta') {
        const delta = data['delta'];
        if (delta && typeof delta === 'object') {
          const reason = (delta as { stop_reason?: unknown }).stop_reason;
          if (typeof reason === 'string') finishReason = reason;
        }
        const usage = data['usage'];
        if (usage && typeof usage === 'object') {
          outputTokens = Number(
            (usage as { output_tokens?: unknown }).output_tokens ?? outputTokens
          );
        }
        return events;
      }

      if (type === 'message_stop') {
        done = true;
        events.push({
          type: 'usage',
          usage: {
            inputTokens,
            outputTokens,
            ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
            ...(cacheReadTokens ? { cacheReadTokens } : {})
          } satisfies UsageSummary
        });
        events.push({
          type: 'finish',
          reason: finishReason === 'tool_use' ? 'tool_calls' : finishReason
        });
        return events;
      }

      if (type === 'error') {
        const error = data['error'];
        events.push({
          type: 'error',
          code: 'PROVIDER_ANTHROPIC_ERROR',
          message:
            error && typeof error === 'object' && 'message' in error
              ? String((error as { message: unknown }).message)
              : 'Anthropic returned an error'
        });
        done = true;
      }

      return events;
    };

    watchdog.arm(firstByteTimeout, 'first-byte');
    try {
      while (!done) {
        let chunk: Uint8Array | undefined;
        let streamDone = false;
        try {
          const readResult = await reader.read();
          chunk = readResult.value;
          streamDone = readResult.done;
        } catch (readError) {
          const phase = watchdog.timedOut;
          if (phase) {
            yield providerTimeoutEvent(phase);
            return;
          }
          if (watchdog.aborted) return;
          throw readError;
        }
        if (streamDone) break;

        // 收到数据即重置空闲计时；处理完再进入下一段空闲
        watchdog.clear();
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          for (const event of processData(line.slice(5).trim())) yield event;
          if (done) break;
        }
        if (done) break;
        watchdog.arm(idleTimeout, 'idle');
      }
    } finally {
      reader.releaseLock();
      watchdog.dispose();
    }
  }
}
