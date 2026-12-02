/**
 * 单 Agent 循环：模型调用 → 工具执行 → 结果回填，直到停止条件。
 */

import { randomUUID } from 'node:crypto';
import type {
  ChatImage,
  ChatMessage,
  ChatProvider,
  ChatReasoningBlock,
  ProviderRequest,
  ProviderToolCall,
  ToolSchema
} from '@nexus/providers';
import type { EventPayloadMap, NexusEventType } from '@nexus/shared';
import type { EventBus } from './event-bus';
import type { PermissionGateway, PermissionLevel } from './permissions';
import { createNexusEvent } from './event-factory';
import { ContextLimitError, type ContextBreakdown, type ContextPreparer } from './context';

export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  artifactId?: string;
  bytes?: number;
  /** 工具产出的图片（视觉内容）；由循环在工具结果后作为 user 消息回注给模型 */
  images?: ChatImage[];
  /** 图片的本地引用，写入 tool.completed 事件供历史重建回注 */
  imageRefs?: { path: string; mime: string }[];
  error?: { code: string; message: string };
}

export interface ToolExecutionContext {
  sessionId: string;
  runId?: string;
  signal?: AbortSignal;
}

export type ToolExecutor = (
  call: ProviderToolCall,
  context: ToolExecutionContext
) => Promise<ToolExecutionResult>;

/**
 * Agent 工具定义：在 Provider schema 之外补充权限与审批要求。
 */
export interface AgentToolDefinition extends ToolSchema {
  permission: PermissionLevel;
  requiresApproval: boolean;
}

export interface AgentLoopOptions {
  provider: ChatProvider;
  providerName?: string;
  model: string;
  messages: ChatMessage[];
  tools?: AgentToolDefinition[];
  blockedTools?: string[];
  executeTool?: ToolExecutor;
  eventBus?: EventBus;
  sessionId: string;
  runId?: string;
  maxSteps?: number;
  maxTokens?: number;
  /**
   * 达到最大步数的那一步追加的收尾指令；追加后该步不再提供工具，强制模型产出结论。
   * 指令追加到最后一条 user/tool 消息末尾（非 system），避免破坏 prompt cache。
   * 用于子代理：避免踩到步数上限就直接失败、丢弃已收集的信息。
   */
  finalStepInstruction?: string;
  extraParams?: Record<string, unknown>;
  prepareContext?: ContextPreparer;
  permissionGateway?: PermissionGateway;
  sanitizeToolInput?: (call: ProviderToolCall) => unknown;
  approveTool?: (
    call: ProviderToolCall,
    tool: AgentToolDefinition,
    approvalId: string
  ) => Promise<boolean>;
  autoApprove?: (call: ProviderToolCall, tool: AgentToolDefinition) => boolean | Promise<boolean>;
  /**
   * 运行中注入的用户引导：每个 step 开始前取一次，返回的 user 消息追加到对话；
   * 完成前若有待注入消息则继续循环，避免引导被丢弃。宿主负责在此回调内写入对应事件。
   */
  takeUserInputs?: () => ChatMessage[] | Promise<ChatMessage[]>;
  /**
   * 审批前的动态门禁：返回非空即直接拒绝该调用（记为 tool.failed，不请求审批）。
   * 用于在不打扰用户的前提下做前置校验，例如未读取插件开发 Skill 前拒绝 plugin_write。
   */
  preAuthorize?: (
    call: ProviderToolCall,
    tool: AgentToolDefinition
  ) => { code: string; message: string } | undefined;
  signal?: AbortSignal;
}

export interface AgentLoopResult {
  messages: ChatMessage[];
  steps: number;
  toolCalls: number;
  finishReason: string;
}

/** 单次 Run 的最大步数默认值；仅作兜底、不对外配置，子代理可传入更小值。 */
const DEFAULT_MAX_STEPS = 100;
/**
 * 无进展检测：同一「工具 + 参数」结果连续相同达到 REPEAT_HINT_THRESHOLD(3) 次时注入纠正提示；
 * 达到 REPEAT_ABORT_THRESHOLD(6) 次后，下一次相同调用在写入前终止（不再执行该次工具）。阈值不可配置。
 */
const REPEAT_HINT_THRESHOLD = 3;
const REPEAT_ABORT_THRESHOLD = 6;
/** 轮询类工具：结果不变属正常，不参与无进展判定 */
const POLLING_TOOLS: ReadonlySet<string> = new Set(['terminal_wait']);
const NO_PROGRESS_HINT =
  'You are repeating the same tool call with an unchanged result. Stop and change your approach, or give your final answer; do not call the same tool with the same arguments again.';
/** 单步最多回注到模型的工具图片数量，避免视觉上下文膨胀。 */
export const MAX_TOOL_RESULT_IMAGES = 4;
/** 工具图片回注提示（英文）：工具返回的图片已作为视觉内容附加，供模型查看。 */
export const TOOL_RESULT_IMAGE_NOTE =
  'The previous tool returned image(s); they are attached for you to inspect.';

/**
 * 稳定序列化：对对象键排序，避免同义参数因键顺序不同而漏判重复调用。
 */
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
};

/**
 * 执行单次 Run；工具失败会作为 tool 消息回填，让模型自行调整。
 */
export class AgentLoop {
  private readonly options: AgentLoopOptions;
  private messages: ChatMessage[];
  private seq = 1;
  private toolCallCount = 0;
  private readonly approvalStatuses = new Map<string, 'approved' | 'rejected'>();
  /** 上一次模型调用返回的真实输入 token，用于下一步校准上下文估算 */
  private lastInputTokens: number | undefined;
  /** 本步上下文构成估算，随 usage.recorded 上报，供 UI/插件展示占比 */
  private lastBreakdown: ContextBreakdown | undefined;
  /** 上一次工具调用的签名、结果与连续次数，用于无进展检测 */
  private lastCallSignature: string | undefined;
  private lastCallOutcome: string | undefined;
  private repeatCount = 0;
  /** 是否已在最后一步注入收尾指令，避免重复注入 */
  private finalStepApplied = false;
  /** 本 Run 是否已因空回复自动重试一次 */
  private emptyResponseRetried = false;
  /** 无进展检测：是否已为当前重复签名注入过纠正提示 */
  private noProgressHinted = false;

  constructor(options: AgentLoopOptions) {
    this.options = options;
    this.messages = [...options.messages];
  }

  private emit<T extends NexusEventType>(type: T, payload: EventPayloadMap[T]): void {
    const bus = this.options.eventBus;
    if (!bus) return;

    const input =
      this.options.runId === undefined
        ? { sessionId: this.options.sessionId, seq: this.seq, type, payload }
        : {
            sessionId: this.options.sessionId,
            runId: this.options.runId,
            seq: this.seq,
            type,
            payload
          };

    bus.publish(createNexusEvent(input));
    this.seq += 1;
  }

  async run(): Promise<AgentLoopResult> {
    const startedAt = Date.now();
    const maxSteps = this.options.maxSteps ?? DEFAULT_MAX_STEPS;

    this.emit('run.started', { model: this.options.model });

    for (let step = 1; step <= maxSteps; step += 1) {
      if (this.options.signal?.aborted) {
        this.emit('run.cancelled', { reason: 'aborted' });
        return {
          messages: this.messages,
          steps: step - 1,
          toolCalls: this.toolCallCount,
          finishReason: 'aborted'
        };
      }

      // 注入运行中排队的用户引导（每个 step 开始前取一次）
      if (this.options.takeUserInputs) {
        const injected = await this.options.takeUserInputs();
        if (injected.length) this.messages.push(...injected);
      }

      // 最后一步：追加收尾指令并撤下工具，强制模型产出结论而不是被硬中断。
      // 追加到最后一条 user/tool 消息文本末尾（非 system），避免 provider 把
      // 中途 system 消息提升到顶层前缀而破坏 prompt cache 与位置强调。
      const finalInstruction = this.options.finalStepInstruction;
      const isFinalStep = Boolean(finalInstruction) && step === maxSteps;
      if (isFinalStep && !this.finalStepApplied && finalInstruction) {
        this.finalStepApplied = true;
        this.appendInstruction(finalInstruction);
      }

      try {
        await this.prepareContext();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code = error instanceof ContextLimitError ? error.code : 'CONTEXT_PREPARE_FAILED';
        this.emit('run.failed', { error: { code, message } });
        throw error instanceof Error ? error : new Error(message);
      }

      const assistantMessageId = randomUUID();
      const stepStartedAt = Date.now();
      const result = await this.runStep(assistantMessageId, isFinalStep ? [] : undefined);
      // 单条助手消息的生成耗时（仅本步模型调用，不含上下文准备）；时钟回拨时夹紧为非负
      const stepDurationMs = Math.max(0, Date.now() - stepStartedAt);

      if (this.options.signal?.aborted) {
        this.emit('run.cancelled', { reason: 'aborted' });
        return {
          messages: this.messages,
          steps: step - 1,
          toolCalls: this.toolCallCount,
          finishReason: 'aborted'
        };
      }

      if (result.error) {
        this.emit('run.failed', { error: result.error });
        throw new Error(`${result.error.code}: ${result.error.message}`);
      }

      this.toolCallCount += result.toolCalls.length;

      // 空回复（无正文、无工具、非截断）：自动重试一次，注入提示后重来；仍空则按失败处理。
      if (
        result.toolCalls.length === 0 &&
        result.finishReason !== 'length' &&
        !result.text.trim() &&
        !this.emptyResponseRetried &&
        !isFinalStep
      ) {
        this.emptyResponseRetried = true;
        // 撤下本次（可能只有 reasoning 的）尝试，避免重试后留下空的思考块
        this.emit('message.superseded', { messageId: assistantMessageId, reason: 'empty_retry' });
        this.appendInstruction(
          'Your previous reply was empty. Respond with text, or call a tool; do not return an empty message.'
        );
        continue;
      }

      if (result.text || result.reasoning || result.toolCalls.length) {
        const assistantMessage: ChatMessage = {
          role: 'assistant',
          content: result.text,
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          ...(result.reasoningBlocks.length ? { reasoningBlocks: result.reasoningBlocks } : {}),
          ...(result.toolCalls.length ? { toolCalls: result.toolCalls } : {})
        };
        this.messages.push(assistantMessage);
        this.emit('message.completed', {
          messageId: assistantMessageId,
          role: 'assistant',
          content: result.text,
          ...(result.reasoning ? { reasoning: result.reasoning } : {}),
          ...(result.reasoningBlocks.length ? { reasoningBlocks: result.reasoningBlocks } : {}),
          durationMs: stepDurationMs
        });
      }

      if (result.toolCalls.length === 0) {
        const failure =
          result.finishReason === 'length'
            ? {
                code: 'AGENT_OUTPUT_LIMIT',
                message:
                  'The model hit its output limit before finishing. Narrow the task or ask it to write output in segments via tools.'
              }
            : !result.text.trim()
              ? {
                  code: 'AGENT_EMPTY_RESPONSE',
                  message:
                    'The model produced no valid reply. Retry, or ask it explicitly to use a tool or give a more specific goal.'
                }
              : undefined;
        if (failure) {
          this.emit('run.failed', { error: failure });
          return {
            messages: this.messages,
            steps: step,
            toolCalls: this.toolCallCount,
            finishReason: 'failed'
          };
        }
        // 完成前再取一次引导：有则继续本轮，避免用户刚要补充内容时被忽略
        if (this.options.takeUserInputs) {
          const lateInputs = await this.options.takeUserInputs();
          if (lateInputs.length) {
            this.messages.push(...lateInputs);
            continue;
          }
        }
        this.emit('run.completed', { durationMs: Date.now() - startedAt });
        return {
          messages: this.messages,
          steps: step,
          toolCalls: this.toolCallCount,
          finishReason: result.finishReason
        };
      }

      const stepImages: ChatImage[] = [];
      for (const call of result.toolCalls) {
        this.emit('tool.requested', {
          toolCallId: call.id,
          name: call.name,
          input: this.options.sanitizeToolInput?.(call) ?? call.arguments
        });

        // 无进展检测：同一工具+参数且结果不变才判定；轮询类工具豁免
        const isPolling = POLLING_TOOLS.has(call.name);
        const signature = `${call.name}\u0000${stableStringify(call.arguments)}`;
        if (!isPolling && this.shouldAbortForNoProgress(signature)) {
          const error = {
            code: 'AGENT_NO_PROGRESS',
            message: `Detected a repeated identical tool call (${call.name}) with an unchanged result; stopped this run. Change approach or provide more information.`
          };
          this.recordToolFailure(call, error);
          this.emit('run.failed', { error });
          return {
            messages: this.messages,
            steps: step,
            toolCalls: this.toolCallCount,
            finishReason: 'no_progress'
          };
        }

        const denied = await this.authorizeTool(call);
        if (denied) {
          this.recordToolFailure(call, denied);
          if (!isPolling) this.noteOutcome(signature, `denied:${denied.code}`);
          continue;
        }

        const toolResult = await this.executeTool(call);

        if (toolResult.ok) {
          this.emit('tool.completed', {
            toolCallId: call.id,
            ok: true,
            output: toolResult.output,
            ...(toolResult.artifactId === undefined ? {} : { artifactId: toolResult.artifactId }),
            ...(toolResult.bytes === undefined ? {} : { bytes: toolResult.bytes }),
            ...(toolResult.imageRefs?.length ? { images: toolResult.imageRefs } : {})
          });
        } else {
          this.emit('tool.failed', {
            toolCallId: call.id,
            error: toolResult.error ?? { code: 'TOOL_FAILED', message: 'Tool execution failed' }
          });
        }

        const outcome = toolResult.ok
          ? toolResult.output
          : JSON.stringify(toolResult.error ?? { code: 'TOOL_FAILED' });
        // 先提示后终止：达到提示阈值时注入纠正指令；到终止阈值才失败（在下次调用前判定）
        if (!isPolling) {
          this.noteOutcome(signature, outcome);
          if (this.repeatCount >= REPEAT_HINT_THRESHOLD && !this.noProgressHinted) {
            this.noProgressHinted = true;
            this.appendInstruction(NO_PROGRESS_HINT);
          }
        }

        const approvalStatus = this.approvalStatuses.get(call.id);
        this.approvalStatuses.delete(call.id);
        this.messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: toolResult.ok ? toolResult.output : JSON.stringify(toolResult.error),
          ...(approvalStatus === undefined ? {} : { approvalStatus })
        });
        // 收集工具产出的图片，待本步所有工具结果写入后统一作为视觉内容回注
        if (toolResult.ok && toolResult.images?.length) {
          stepImages.push(...toolResult.images);
        }
      }

      // 工具结果必须紧随助手 tool_calls 且不可插入其它角色，因此图片在整步工具结果后以一条 user 消息回注
      if (stepImages.length) {
        this.messages.push({
          role: 'user',
          content: TOOL_RESULT_IMAGE_NOTE,
          images: stepImages.slice(0, MAX_TOOL_RESULT_IMAGES)
        });
      }

      if (this.options.signal?.aborted) {
        // 用户停止：保留已生成内容并标记未完成，供界面展示与重新生成定位边界
        if (
          result.text ||
          result.reasoning ||
          result.reasoningBlocks.length ||
          result.toolCalls.length
        ) {
          this.messages.push({
            role: 'assistant',
            content: result.text,
            ...(result.reasoning ? { reasoning: result.reasoning } : {}),
            ...(result.reasoningBlocks.length ? { reasoningBlocks: result.reasoningBlocks } : {}),
            ...(result.toolCalls.length ? { toolCalls: result.toolCalls } : {})
          });
          this.emit('message.completed', {
            messageId: assistantMessageId,
            role: 'assistant',
            content: result.text,
            ...(result.reasoning ? { reasoning: result.reasoning } : {}),
            ...(result.reasoningBlocks.length ? { reasoningBlocks: result.reasoningBlocks } : {}),
            durationMs: stepDurationMs,
            partial: true
          });
        }
        this.emit('run.cancelled', { reason: 'aborted' });
        return {
          messages: this.messages,
          steps: step - 1,
          toolCalls: this.toolCallCount,
          finishReason: 'aborted'
        };
      }
    }

    const error = {
      code: 'RUN_MAX_STEPS',
      message: `Reached the maximum steps (${maxSteps}). The run stopped; click “Continue” to keep going, or send a new message.`
    };
    this.emit('run.failed', { error });
    return {
      messages: this.messages,
      steps: maxSteps,
      toolCalls: this.toolCallCount,
      finishReason: 'max_steps'
    };
  }

  /**
   * 调用宿主提供的上下文准备器；压缩事件由循环统一写入，保证序号一致。
   */
  private async prepareContext(): Promise<void> {
    const preparer = this.options.prepareContext;
    if (!preparer) return;

    // 把上一步真实输入 token 交给准备器校准估算；消费后清空，避免重复用于无关请求
    const actualInputTokens = this.lastInputTokens;
    this.lastInputTokens = undefined;
    const prepared = await preparer(this.messages, actualInputTokens);
    if (prepared.usage && this.options.providerName) {
      this.emit('usage.recorded', {
        provider: this.options.providerName,
        model: this.options.model,
        inputTokens: prepared.usage.inputTokens,
        outputTokens: prepared.usage.outputTokens,
        ...(prepared.usage.cacheWriteTokens === undefined
          ? {}
          : { cacheWriteTokens: prepared.usage.cacheWriteTokens }),
        ...(prepared.usage.cacheReadTokens === undefined
          ? {}
          : { cacheReadTokens: prepared.usage.cacheReadTokens }),
        ...(prepared.usage.cost === undefined ? {} : { cost: prepared.usage.cost }),
        auxiliary: true
      });
    }

    if (prepared.compacted) {
      this.emit('context.compacted', {
        beforeTokens: prepared.beforeTokens ?? 0,
        afterTokens: prepared.afterTokens ?? 0,
        strategy: prepared.strategies?.join('+') || 'compacted',
        ...(prepared.summaryRef === undefined ? {} : { summaryRef: prepared.summaryRef }),
        ...(prepared.snapshotRef === undefined ? {} : { snapshotRef: prepared.snapshotRef }),
        ...(prepared.artifactIds === undefined ? {} : { artifactIds: prepared.artifactIds })
      });
    }

    this.messages = prepared.messages;
    this.lastBreakdown = prepared.breakdown;
  }

  /**
   * 把指令追加到最后一条 user/tool 消息末尾；没有合适的消息时新增一条 user 消息。
   * 追加到消息文本末尾（而非中途 system 消息），保证指令处于最后、位置强调不被 provider 提升到顶层。
   */
  private appendInstruction(instruction: string): void {
    const index = this.messages.length - 1;
    const last = this.messages[index];
    if (last && (last.role === 'user' || last.role === 'tool')) {
      // 用新对象替换而非就地修改，避免已经发往 provider 的请求快照被后续指令污染
      this.messages[index] = { ...last, content: `${last.content}\n\n${instruction}` };
      return;
    }
    this.messages.push({ role: 'user', content: instruction });
  }

  /**
   * 执行一步模型调用，收集文本、工具调用与 usage。
   */
  private async runStep(
    messageId: string,
    toolsOverride?: AgentToolDefinition[]
  ): Promise<{
    text: string;
    reasoning: string;
    reasoningBlocks: ChatReasoningBlock[];
    toolCalls: ProviderToolCall[];
    finishReason: string;
    error?: { code: string; message: string };
  }> {
    // toolsOverride 传空数组表示本步不提供工具（用于强制收尾）
    const tools = toolsOverride ?? this.options.tools;
    const request: ProviderRequest = {
      model: this.options.model,
      messages: [...this.messages],
      ...(tools && tools.length ? { tools } : {}),
      ...(this.options.extraParams ? { extraParams: this.options.extraParams } : {}),
      ...(this.options.maxTokens === undefined ? {} : { maxTokens: this.options.maxTokens }),
      ...(this.options.signal ? { signal: this.options.signal } : {})
    };

    let text = '';
    let reasoning = '';
    const reasoningBlocks: ChatReasoningBlock[] = [];
    let finishReason = 'stop';
    let error: { code: string; message: string } | undefined;
    const toolCalls: ProviderToolCall[] = [];
    let deltaBuffer = '';
    let lastDeltaAt = 0;
    let flushedDelta = false;
    let reasoningBuffer = '';
    let lastReasoningAt = 0;
    let flushedReasoning = false;

    /**
     * 首个增量立即下发保证首字延迟，后续按时间/长度合并后持久化。
     */
    const flushReasoning = (): void => {
      if (!reasoningBuffer) return;
      this.emit('message.reasoning.delta', { messageId, text: reasoningBuffer });
      reasoningBuffer = '';
      lastReasoningAt = Date.now();
      flushedReasoning = true;
    };

    const flushDelta = (): void => {
      if (!deltaBuffer) return;
      this.emit('message.delta', { messageId, text: deltaBuffer });
      deltaBuffer = '';
      lastDeltaAt = Date.now();
      flushedDelta = true;
    };

    try {
      for await (const event of this.options.provider.stream(request)) {
        switch (event.type) {
          case 'reasoning-delta':
            reasoning += event.text;
            if (event.text) {
              reasoningBuffer += event.text;
              const now = Date.now();
              if (
                !flushedReasoning ||
                reasoningBuffer.length >= 96 ||
                (lastReasoningAt > 0 && now - lastReasoningAt >= 80)
              ) {
                flushReasoning();
              }
            }
            break;
          case 'text-delta':
            text += event.text;
            if (event.text) {
              deltaBuffer += event.text;
              const now = Date.now();
              if (
                !flushedDelta ||
                deltaBuffer.length >= 96 ||
                (lastDeltaAt > 0 && now - lastDeltaAt >= 80)
              ) {
                flushDelta();
              }
            }
            break;
          case 'reasoning-block':
            reasoningBlocks.push(event.block);
            break;
          case 'tool-call-end':
            toolCalls.push(event.toolCall);
            break;
          case 'usage':
            this.lastInputTokens = event.usage.inputTokens;
            if (this.options.providerName) {
              this.emit('usage.recorded', {
                messageId,
                provider: this.options.providerName,
                model: this.options.model,
                inputTokens: event.usage.inputTokens,
                outputTokens: event.usage.outputTokens,
                ...(event.usage.cacheWriteTokens === undefined
                  ? {}
                  : { cacheWriteTokens: event.usage.cacheWriteTokens }),
                ...(event.usage.cacheReadTokens === undefined
                  ? {}
                  : { cacheReadTokens: event.usage.cacheReadTokens }),
                ...(event.usage.cost === undefined ? {} : { cost: event.usage.cost }),
                ...(this.lastBreakdown
                  ? {
                      systemTokens: this.lastBreakdown.systemTokens,
                      toolsTokens: this.lastBreakdown.toolsTokens,
                      historyTokens: this.lastBreakdown.historyTokens
                    }
                  : {})
              });
            }
            break;
          case 'finish':
            finishReason = event.reason;
            break;
          case 'error':
            error = { code: event.code, message: event.message };
            break;
          default:
            break;
        }

        if (error) break;
      }
    } catch (streamError) {
      error = {
        code: 'PROVIDER_STREAM_FAILED',
        message: streamError instanceof Error ? streamError.message : String(streamError)
      };
    }

    flushReasoning();
    flushDelta();
    return {
      text,
      reasoning,
      reasoningBlocks,
      toolCalls,
      finishReason,
      ...(error ? { error } : {})
    };
  }

  /**
   * 同一调用且结果已连续相同达到阈值时才终止；结果在变化时视为有进展。
   */
  private shouldAbortForNoProgress(signature: string): boolean {
    return signature === this.lastCallSignature && this.repeatCount >= REPEAT_ABORT_THRESHOLD;
  }

  /**
   * 记录本次调用签名与结果；只有签名和结果都与上次相同时才累加重复次数。
   */
  private noteOutcome(signature: string, outcome: string): void {
    if (signature === this.lastCallSignature && outcome === this.lastCallOutcome) {
      this.repeatCount += 1;
      return;
    }
    this.lastCallSignature = signature;
    this.lastCallOutcome = outcome;
    this.repeatCount = 1;
    this.noProgressHinted = false;
  }

  /**
   * 工具调用前的权限与审批门禁；拒绝时返回结构化错误。
   */
  private async authorizeTool(
    call: ProviderToolCall
  ): Promise<{ code: string; message: string } | undefined> {
    const tool = this.options.tools?.find((item) => item.name === call.name);
    if (!tool) {
      if (this.options.blockedTools?.includes(call.name)) {
        return {
          code: 'TOOL_MODE_DENIED',
          message: `Tool not available in the current mode: ${call.name}`
        };
      }
      return { code: 'TOOL_NOT_FOUND', message: `Unknown tool: ${call.name}` };
    }

    const gateway = this.options.permissionGateway;
    if (!gateway || !gateway.has(tool.permission)) {
      return {
        code: 'TOOL_PERMISSION_DENIED',
        message: `Missing tool permission: ${tool.permission}`
      };
    }

    // 审批前的动态门禁：命中即直接拒绝，不打扰用户走审批
    const preDenied = this.options.preAuthorize?.(call, tool);
    if (preDenied) return preDenied;

    if (tool.requiresApproval) {
      if (this.options.autoApprove && (await this.options.autoApprove(call, tool))) {
        const approvalId = randomUUID();
        this.emit('approval.auto_approved', {
          approvalId,
          toolCallId: call.id,
          scope: tool.name
        });
        this.approvalStatuses.set(call.id, 'approved');
        return undefined;
      }
      const approve = this.options.approveTool;
      if (!approve) {
        return { code: 'TOOL_APPROVAL_REQUIRED', message: `Tool requires approval: ${call.name}` };
      }

      const approvalId = randomUUID();
      this.emit('approval.requested', {
        approvalId,
        toolCallId: call.id,
        scope: tool.name
      });

      try {
        const approved = await approve(call, tool, approvalId);
        this.emit('approval.resolved', {
          approvalId,
          decision: approved ? 'approved' : 'rejected'
        });
        this.approvalStatuses.set(call.id, approved ? 'approved' : 'rejected');
        if (!approved) {
          return { code: 'TOOL_APPROVAL_DENIED', message: `Tool approval denied: ${call.name}` };
        }
      } catch (error) {
        this.approvalStatuses.set(call.id, 'rejected');
        this.emit('approval.resolved', { approvalId, decision: 'rejected' });
        return {
          code: 'TOOL_APPROVAL_FAILED',
          message: error instanceof Error ? error.message : String(error)
        };
      }
    }

    return undefined;
  }

  /**
   * 将门禁失败记录为 tool.failed，并回填给模型。
   */
  private recordToolFailure(
    call: ProviderToolCall,
    error: { code: string; message: string }
  ): void {
    this.emit('tool.failed', { toolCallId: call.id, error });
    const approvalStatus = this.approvalStatuses.get(call.id);
    this.approvalStatuses.delete(call.id);
    this.messages.push({
      role: 'tool',
      toolCallId: call.id,
      content: JSON.stringify(error),
      ...(approvalStatus === undefined ? {} : { approvalStatus })
    });
  }

  /**
   * 执行单个工具调用；没有执行器或执行抛错时转为结构化失败。
   */
  private async executeTool(call: ProviderToolCall): Promise<ToolExecutionResult> {
    const executor = this.options.executeTool;
    if (!executor) {
      return {
        ok: false,
        output: '',
        error: { code: 'TOOL_EXECUTOR_MISSING', message: `Tool executor missing: ${call.name}` }
      };
    }

    const context: ToolExecutionContext =
      this.options.runId === undefined
        ? {
            sessionId: this.options.sessionId,
            ...(this.options.signal ? { signal: this.options.signal } : {})
          }
        : {
            sessionId: this.options.sessionId,
            runId: this.options.runId,
            ...(this.options.signal ? { signal: this.options.signal } : {})
          };

    try {
      return await executor(call, context);
    } catch (error) {
      return {
        ok: false,
        output: '',
        error: {
          code: 'TOOL_EXECUTION_FAILED',
          message: error instanceof Error ? error.message : String(error)
        }
      };
    }
  }
}
