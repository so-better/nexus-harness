/**
 * OpenAI 兼容 Provider：用 fetch 解析 SSE，归一化为统一流式事件。
 */

import type { UsageSummary } from '@nexus/shared';
import { sanitizeProviderParams } from '@nexus/shared';
import { DEFAULT_STREAM_TIMEOUTS, providerTimeoutEvent, StreamWatchdog } from './stream-timeout';
import type {
  ChatMessage,
  ChatProvider,
  ProviderCapabilities,
  ProviderRequest,
  ProviderStreamEvent,
  ProviderToolCall,
  ToolSchema
} from './types';

export interface OpenAICompatibleConfig {
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  capabilities?: Partial<ProviderCapabilities>;
  /** 携带 tools 时是否回传 assistant 的历史思考内容 */
  reasoningPassback?: boolean | ((model: string) => boolean);
  /** 思考内容使用的消息字段名，默认 reasoning_content */
  reasoningField?: string | ((model: string) => string);
  /** 连接超时（等待响应头）毫秒，默认 30s */
  connectTimeoutMs?: number;
  /** 首字节超时（等待首个流式分片）毫秒，默认 5min */
  firstByteTimeoutMs?: number;
  /** 流空闲超时（相邻分片最大间隔）毫秒，默认 2min */
  idleTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface StreamingToolCall {
  id: string;
  name: string;
  argumentsText: string;
  started: boolean;
}

const DEFAULT_CAPABILITIES: ProviderCapabilities = {
  streaming: true,
  toolCalling: true,
  vision: true,
  reasoning: true
};

/**
 * 把内部消息转换为 OpenAI chat/completions 消息。
 */
const toOpenAIMessage = (
  message: ChatMessage,
  reasoningPassback: boolean,
  reasoningField: string
): Record<string, unknown> => {
  let result: Record<string, unknown>;
  if (message.role === 'tool') {
    result = {
      role: 'tool',
      tool_call_id: message.toolCallId ?? '',
      content: message.content
    };
  } else if (message.images?.length) {
    result = {
      role: message.role,
      content: [
        ...(message.content ? [{ type: 'text', text: message.content }] : []),
        ...message.images.map((image) => ({
          type: 'image_url',
          image_url: { url: `data:${image.mimeType};base64,${image.data}` }
        }))
      ]
    };
  } else if (message.role === 'assistant' && message.toolCalls?.length) {
    result = {
      role: 'assistant',
      content: message.content || null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: {
          name: call.name,
          arguments: JSON.stringify(call.arguments ?? {})
        }
      }))
    };
  } else {
    result = { role: message.role, content: message.content };
  }

  if (
    reasoningPassback &&
    reasoningField &&
    message.role === 'assistant' &&
    message.reasoning?.trim()
  ) {
    result[reasoningField] = message.reasoning;
  }
  return result;
};

/**
 * 把内部工具 schema 转换为 OpenAI function 工具。
 */
const toOpenAITool = (tool: ToolSchema): Record<string, unknown> => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema
  }
});

/**
 * 选出需要回传 reasoning 的 assistant 消息下标。
 * 只有携带 tools 时才回传：DeepSeek 要求工具调用时历史 reasoning_content 必须全量回传，漏传返回 400；
 * 未携带 tools 时不回传 reasoning，避免历史 reasoning 无限累积。
 */
const selectReasoningPassbackIndices = (
  messages: readonly ChatMessage[],
  requiredByTools: boolean
): Set<number> => {
  const indices = new Set<number>();
  if (!requiredByTools) return indices;

  messages.forEach((message, index) => {
    if (message.role === 'assistant' && message.reasoning?.trim()) indices.add(index);
  });
  return indices;
};

/**
 * 尽力解析流式工具参数；失败时保留原始文本。
 */
const parseArguments = (text: string): unknown => {
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/**
 * 从流式 delta 中提取文本，兼容字符串与文本片段数组。
 */
const extractText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';

  return value
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part) {
        const text = (part as { text?: unknown }).text;
        return typeof text === 'string' ? text : '';
      }
      return '';
    })
    .join('');
};

/**
 * OpenAI 兼容流式聊天实现；只依赖标准 fetch。
 */
export class OpenAICompatibleProvider implements ChatProvider {
  readonly capabilities: ProviderCapabilities;

  private readonly config: OpenAICompatibleConfig;

  constructor(config: OpenAICompatibleConfig) {
    this.config = config;
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...config.capabilities };
  }

  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    const fetchImpl = this.config.fetchImpl ?? fetch;
    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`;

    const reasoningPassback =
      typeof this.config.reasoningPassback === 'function'
        ? this.config.reasoningPassback(request.model)
        : this.config.reasoningPassback === true;
    const reasoningField =
      (typeof this.config.reasoningField === 'function'
        ? this.config.reasoningField(request.model)
        : this.config.reasoningField) || 'reasoning_content';
    const reasoningPassbackIndices = reasoningPassback
      ? selectReasoningPassbackIndices(request.messages, Boolean(request.tools?.length))
      : new Set<number>();

    // 三阶段超时：连接、首字节、流空闲；任一超时或调用方取消都会中止底层 fetch 与读取
    const watchdog = new StreamWatchdog(request.signal);
    const connectTimeout = this.config.connectTimeoutMs ?? DEFAULT_STREAM_TIMEOUTS.connectMs;
    const firstByteTimeout = this.config.firstByteTimeoutMs ?? DEFAULT_STREAM_TIMEOUTS.firstByteMs;
    const idleTimeout = this.config.idleTimeoutMs ?? DEFAULT_STREAM_TIMEOUTS.idleMs;

    let response: Response;
    try {
      watchdog.arm(connectTimeout, 'connect');
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          ...this.config.headers
        },
        body: JSON.stringify({
          model: request.model,
          messages: request.messages.map((message, index) =>
            toOpenAIMessage(message, reasoningPassbackIndices.has(index), reasoningField)
          ),
          ...(request.tools?.length ? { tools: request.tools.map(toOpenAITool) } : {}),
          stream: true,
          stream_options: { include_usage: true },
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
          ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
          ...sanitizeProviderParams(request.extraParams)
        }),
        signal: watchdog.controller.signal
      });
      watchdog.clear();
    } catch (fetchError) {
      const phase = watchdog.timedOut;
      watchdog.dispose();
      if (phase) {
        yield providerTimeoutEvent(phase);
        return;
      }
      if (watchdog.aborted) return;
      throw fetchError;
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
    const toolCalls = new Map<number, StreamingToolCall>();
    let buffer = '';
    let finishReason = 'stop';
    let done = false;

    /**
     * 处理单行 SSE，返回需要下发的事件并更新工具调用状态。
     */
    const processLine = (rawLine: string): ProviderStreamEvent[] => {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) return [];

      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') {
        done = true;
        return [];
      }

      let data: unknown;
      try {
        data = JSON.parse(payload);
      } catch {
        return [];
      }

      const chunk = data as {
        choices?: Array<{
          delta?: {
            content?: unknown;
            reasoning_content?: unknown;
            reasoning?: unknown;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          finish_reason?: string | null;
        }>;
        usage?: Record<string, unknown>;
      };
      const events: ProviderStreamEvent[] = [];

      if (chunk.usage) {
        const details = chunk.usage['prompt_tokens_details'] as
          { cached_tokens?: number } | undefined;
        // OpenAI 用 prompt_tokens_details.cached_tokens，DeepSeek 用 prompt_cache_hit_tokens；
        // 版本/代理差异下两者都可能缺失，缺失时视为 0。
        const cacheReadTokens = Number(
          details?.cached_tokens ?? chunk.usage['prompt_cache_hit_tokens'] ?? 0
        );
        const usage: UsageSummary = {
          inputTokens: Number(chunk.usage['prompt_tokens'] ?? 0),
          outputTokens: Number(chunk.usage['completion_tokens'] ?? 0),
          ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
          ...(typeof chunk.usage['cost'] === 'number' ? { cost: chunk.usage['cost'] } : {})
        };
        events.push({ type: 'usage', usage });
      }

      const choice = chunk.choices?.[0];
      if (!choice) return events;

      const delta = choice.delta ?? {};
      const text = extractText(delta.content);
      if (text) events.push({ type: 'text-delta', text });

      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (typeof reasoning === 'string' && reasoning) {
        events.push({ type: 'reasoning-delta', text: reasoning });
      }

      for (const part of delta.tool_calls ?? []) {
        const index = part.index ?? 0;
        let entry = toolCalls.get(index);
        if (!entry) {
          entry = {
            id: part.id ?? `call_${index}`,
            name: part.function?.name ?? '',
            argumentsText: '',
            started: false
          };
          toolCalls.set(index, entry);
        }

        if (part.id) entry.id = part.id;
        if (part.function?.name) entry.name = part.function.name;

        if (!entry.started && entry.name) {
          entry.started = true;
          events.push({ type: 'tool-call-start', id: entry.id, name: entry.name });
        }

        if (part.function?.arguments) {
          entry.argumentsText += part.function.arguments;
          events.push({
            type: 'tool-call-delta',
            id: entry.id,
            argumentsDelta: part.function.arguments
          });
        }
      }

      if (choice.finish_reason) {
        finishReason = choice.finish_reason;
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
          for (const event of processLine(rawLine)) yield event;
          if (done) break;
        }
        if (done) break;
        watchdog.arm(idleTimeout, 'idle');
      }

      buffer += decoder.decode();

      // 处理没有以换行结束的最后一行
      if (!done && buffer.trim()) {
        for (const event of processLine(buffer)) yield event;
      }
    } finally {
      reader.releaseLock();
      watchdog.dispose();
    }

    for (const entry of toolCalls.values()) {
      const toolCall: ProviderToolCall = {
        id: entry.id,
        name: entry.name,
        arguments: parseArguments(entry.argumentsText)
      };
      yield { type: 'tool-call-end', toolCall };
    }

    yield { type: 'finish', reason: finishReason };
  }
}
