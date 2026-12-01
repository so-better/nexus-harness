/**
 * 单 Agent 循环：模型调用 → 工具执行 → 结果回填，直到停止条件。
 */

import { randomUUID } from 'node:crypto';
import type {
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
  /** reasoning 字符预算；超过后中断本步并触发纠正 */
  reasoningBudgetChars?: number;
  /**
   * 是否可用本地写/执行工具（有工作区且非 Plan 只读）。默认 true。
   * 为 false 时，推理超限的纠正提示不引导 write_file / apply_patch / run_command，改为引导 save_file。
   */
  canUseLocalMutationTools?: boolean;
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

const DEFAULT_MAX_STEPS = 50;
/**
 * 单步推理字符预算：仅作兜底，正常远不会触发。
 * 取值故意放大，避免模型“在思考里起草完整实现”时被中途掐断；
 * 真正的兜底是每步的 maxOutputTokens 与整体步数上限。
 */
const DEFAULT_REASONING_BUDGET_CHARS = 200_000;
/**
 * 连续“同一工具 + 同一参数 + 同一结果”达到该次数即终止，避免无进展烧 token。
 * 只比较结果，不中途跳过，避免误伤 terminal_wait 之类的轮询调用。
 */
const REPEAT_ABORT_THRESHOLD = 6;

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
/** 推理超限时最多注入几次纠正提示并重试。给模型的硬编码文本统一英文。 */
const MAX_REASONING_RETRIES = 2;
const REASONING_CORRECTION_PROMPT =
  'You drafted a full implementation inside reasoning and hit the budget. Stop expanding code or file contents in reasoning now: to produce a file, immediately call the appropriate tool and put the full content in its arguments (e.g. write_file / apply_patch / plugin_write / save_file); to run a command, call run_command. Do not keep writing the body in your thinking.';
/** 无工作区版本：不提及本地文件/命令工具，避免暗示模型去尝试它们 */
const REASONING_CORRECTION_PROMPT_NO_LOCAL =
  'You drafted a full implementation inside reasoning and hit the budget. Stop expanding code or file contents in reasoning now: there is no workspace, so local file/command tools are unavailable; to produce a file, immediately call save_file / save_* / plugin_write and put the full content in its arguments. Do not keep writing the body in your thinking.';
/** 推理超限失败文案：作为持久化进会话的消息内容（模型可见），英文即可；界面展示由渲染层按错误码本地化 */
const REASONING_LIMIT_MESSAGE =
  'Thinking used more budget than expected, so I paused to avoid further spend. Click “Continue” and I’ll finish, or just tell me the file and requirements.';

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
  /** 是否已注入推理超限的纠正指令，避免重复注入 */
  private reasoningCorrectionApplied = false;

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
    let reasoningRetries = 0;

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

      if (result.reasoningLimit) {
        // 最后一步无法再重试（步数已用尽），直接以推理超限失败，避免落到 RUN_MAX_STEPS
        if (!isFinalStep && reasoningRetries < MAX_REASONING_RETRIES) {
          reasoningRetries += 1;
          // 被中断的尝试只有 reasoning 增量，必须标记掉，避免重试后出现两个思考块
          this.emit('message.superseded', {
            messageId: assistantMessageId,
            reason: 'reasoning_limit'
          });
          // 纠正指令追加到最后一条 user/tool 消息末尾，作为最后、最强的指令；
          // 中途 system 消息可能被 provider 提升到顶层前缀而失去位置强调。
          if (!this.reasoningCorrectionApplied) {
            this.reasoningCorrectionApplied = true;
            this.appendInstruction(
              this.options.canUseLocalMutationTools === false
                ? REASONING_CORRECTION_PROMPT_NO_LOCAL
                : REASONING_CORRECTION_PROMPT
            );
          }
          continue;
        }
        const failure = {
          code: 'AGENT_REASONING_LIMIT',
          message: REASONING_LIMIT_MESSAGE
        };
        this.emit('run.failed', { error: failure });
        return {
          messages: this.messages,
          steps: step,
          toolCalls: this.toolCallCount,
          finishReason: 'failed'
        };
      }

      this.toolCallCount += result.toolCalls.length;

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
        this.emit('run.completed', { durationMs: Date.now() - startedAt });
        return {
          messages: this.messages,
          steps: step,
          toolCalls: this.toolCallCount,
          finishReason: result.finishReason
        };
      }

      for (const call of result.toolCalls) {
        this.emit('tool.requested', {
          toolCallId: call.id,
          name: call.name,
          input: this.options.sanitizeToolInput?.(call) ?? call.arguments
        });

        // 无进展检测：同一工具+参数且返回结果长期不变才终止，避免误伤轮询类工具
        const signature = `${call.name}\u0000${stableStringify(call.arguments)}`;
        if (this.shouldAbortForNoProgress(signature)) {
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
          this.noteOutcome(signature, `denied:${denied.code}`);
          continue;
        }

        const toolResult = await this.executeTool(call);

        if (toolResult.ok) {
          this.emit('tool.completed', {
            toolCallId: call.id,
            ok: true,
            output: toolResult.output,
            ...(toolResult.artifactId === undefined ? {} : { artifactId: toolResult.artifactId }),
            ...(toolResult.bytes === undefined ? {} : { bytes: toolResult.bytes })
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
        this.noteOutcome(signature, outcome);

        const approvalStatus = this.approvalStatuses.get(call.id);
        this.approvalStatuses.delete(call.id);
        this.messages.push({
          role: 'tool',
          toolCallId: call.id,
          content: toolResult.ok ? toolResult.output : JSON.stringify(toolResult.error),
          ...(approvalStatus === undefined ? {} : { approvalStatus })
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
    const last = this.messages[this.messages.length - 1];
    if (last && (last.role === 'user' || last.role === 'tool')) {
      last.content = `${last.content}\n\n${instruction}`;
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
    reasoningLimit?: boolean;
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
    let reasoningLimit = false;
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
      streamLoop: for await (const event of this.options.provider.stream(request)) {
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

        // 只在还没有正文和工具调用时触发；留给最终回答和工具参数足够预算
        if (
          !reasoningLimit &&
          !text.trim() &&
          toolCalls.length === 0 &&
          reasoning.length > (this.options.reasoningBudgetChars ?? DEFAULT_REASONING_BUDGET_CHARS)
        ) {
          reasoningLimit = true;
          finishReason = 'reasoning_limit';
          break streamLoop;
        }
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
      ...(reasoningLimit ? { reasoningLimit: true } : {}),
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
