/**
 * Agent IPC：异步启动 Run、持久化事件、转发事件并支持按窗口取消。
 */

import { mt } from '../i18n';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { createNexusEvent } from '@nexus/core';
import type { MessageAttachment, NexusEvent } from '@shared/events';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import {
  agentQueueInputSchema,
  agentRunInputSchema,
  approvalResolveInputSchema,
  type AgentCancelResult,
  type AgentQueueInputResult,
  type AgentStartResult,
  type ApprovalResolveResult,
  type SessionSummary
} from '@shared/ipc/contracts';
import { askUserResolveInputSchema, type AskUserResolveResult } from '@shared/ask-user';
import { isRecoverableFailure } from '@shared/agent-errors';
import { parseExplicitSkill } from '@shared/skills';
import { fail, ok, type Result } from '@shared/ipc/result';
import {
  AgentService,
  buildModelExtraParams,
  createAgentProvider
} from '../services/agent/agent-service';
import { createSkillService } from '../services/skills/skill-service';
import { getMcpService } from '../services/mcp/mcp-service-instance';
import { approvalService } from '../services/agent/approval-service';
import { canAutoApproveWorkspace } from '../services/agent/approval-policy';
import { askUserService } from '../services/agent/ask-user-service';
import { workspaceAuthService } from '../services/agent/workspace-auth-service';
import { providerStore } from '../services/provider/provider-store';
import { getDatabase } from '../services/storage/database';
import { EventStore } from '../services/session/event-store';
import { RunStore } from '../services/session/run-store';
import { createSessionService } from '../services/session/create-session-service';
import { generateSessionTitle, resolveTitleSubject } from '../services/session/session-title';
import { getPluginHost } from '../services/plugins/plugin-host-instance';
import { broadcastPluginEvent } from '../services/plugins/plugin-events';
import { notifyAgentEvent } from '../services/notifications/notification-service';
import { SessionHistoryService } from '../services/session/session-history';
import { ArtifactService } from '../services/artifacts/artifact-service';
import { collectSupersededMessageIds } from '../services/session/branch-supersede';
import { AttachmentService } from '../services/attachments/attachment-service';
import { getAppDataPaths } from '../services/storage/paths';
import { loadImageSettings } from '../services/settings/image-settings';
import { loadSearchSettings } from '../services/settings/search-settings';
import { loadTerminalSettings } from '../services/settings/terminal-settings';
import {
  enqueueRunInput,
  getRun,
  getRunForSession,
  hasRunForSession,
  registerRun,
  takeRunInputs,
  unregisterRun,
  type ActiveRun
} from '../services/agent/run-registry';

/**
 * 从工具参数提取用户实际请求的路径，避免无工作区时只能授权 Desktop。
 * 文件名会转换为所在目录；相对路径以用户主目录为基准。
 * 目标不存在时上溯到最近的已存在目录，但拒绝把主目录或其上级作为建议授权，
 * 避免一次授权意外放开整个家目录。
 */
const workspacePathFromCall = async (name: string, input: unknown): Promise<string | undefined> => {
  const record = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const raw = name === 'run_command' ? record['cwd'] : (record['path'] ?? record['cwd']);
  if (typeof raw !== 'string' || !raw.trim()) return undefined;

  const home = app.getPath('home');
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;
  if (!isAbsolute(expanded)) return undefined;
  let current = expanded;
  for (;;) {
    try {
      const info = await stat(current);
      const directory = info.isDirectory() ? current : dirname(current);
      // 不允许把主目录、主目录的祖先或文件系统根作为建议授权
      const isFilesystemRoot = dirname(directory) === directory;
      if (directory === home || home.startsWith(`${directory}${sep}`) || isFilesystemRoot) {
        return undefined;
      }
      return directory;
    } catch {
      const parent = dirname(current);
      if (parent === current) return undefined;
      current = parent;
    }
  }
};

/**
 * 统一取消活跃 Run，并同时释放审批、提问与目录授权等待。
 */
const cancelActiveRun = (active: ActiveRun): void => {
  approvalService.cancelRun(active.runId);
  askUserService.cancelRun(active.runId);
  workspaceAuthService.cancelRun(active.runId);
  active.controller.abort();
};

/**
 * 注册 agent:run、agent:cancel 与 agent:cancelSession；事件只回传给发起窗口。
 */
export const registerAgentIpc = (): void => {
  const db = getDatabase();
  const events = new EventStore(db);
  const sessions = createSessionService(db, events);
  const runs = new RunStore(db);
  const history = new SessionHistoryService(events, new ArtifactService(undefined, db));
  const attachments = new AttachmentService(db);
  // 应用数据目录中的内容数据对 Agent 只读开放（免授权、无需工作区）；按会话收窄到本会话子目录，避免跨会话读取
  const resolveReadOnlyRoots = (sessionId: string): string[] => {
    const paths = getAppDataPaths();
    // artifacts 会对 sessionId 做净化，此处保持一致
    const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return [
      join(paths.attachments, sessionId),
      join(paths.files, sessionId),
      join(paths.files, 'exports', sessionId),
      join(paths.artifacts, safeSession),
      paths.knowledge
    ];
  };
  const resolveSandboxRoot = (sessionId: string): string => {
    // 宿主沙箱：按会话隔离的 scratch 目录，命令/脚本与依赖安装都落在这里
    const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return join(getAppDataPaths().sandbox, safeSession);
  };
  const skills = createSkillService();
  const agentService = new AgentService({
    database: db,
    skills,
    mcp: getMcpService(),
    resolveReadOnlyRoots,
    resolveSandboxRoot,
    imageSettings: loadImageSettings,
    searchSettings: loadSearchSettings,
    terminalSettings: loadTerminalSettings,
    memoryExtraction: true,
    generalSettings: {
      onChange: (state) => {
        for (const window of BrowserWindow.getAllWindows()) {
          window.webContents.send(IPC_CHANNELS.settingsGeneralChanged, state);
        }
      }
    }
  });

  const broadcastSession = (session: SessionSummary): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(IPC_CHANNELS.sessionChanged, session);
    }
  };

  ipcMain.handle(
    IPC_CHANNELS.agentRun,
    async (event, rawInput: unknown): Promise<Result<AgentStartResult>> => {
      const parsed = agentRunInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('AGENT_INVALID_INPUT', mt('ipc.agentRunInvalid'), parsed.error.flatten());
      }

      try {
        const session = sessions.get(parsed.data.sessionId);
        if (!session) {
          return fail(
            'SESSION_NOT_FOUND',
            mt('ipc.sessionNotFoundId', { id: parsed.data.sessionId })
          );
        }
        if (hasRunForSession(parsed.data.sessionId)) {
          return fail(
            'SESSION_BUSY',
            mt('ipc.sessionAlreadyRunningRun', { id: parsed.data.sessionId })
          );
        }

        const provider = await providerStore.get(parsed.data.providerId);
        if (!provider) {
          return fail(
            'PROVIDER_NOT_FOUND',
            mt('ipc.providerNotFound', { id: parsed.data.providerId })
          );
        }
        if (!provider.enabled) {
          return fail(
            'PROVIDER_DISABLED',
            mt('ipc.providerDisabled', { id: parsed.data.providerId })
          );
        }
        if (
          !provider.models.some(
            (model) => model.id === parsed.data.modelId && model.role !== 'image'
          )
        ) {
          return fail(
            'PROVIDER_MODEL_NOT_FOUND',
            mt('ipc.providerModelNotFound', { id: parsed.data.modelId })
          );
        }

        if (parsed.data.editMessageId && parsed.data.regenerateMessageId) {
          return fail('AGENT_INVALID_INPUT', mt('ipc.agentEditAndRegenerateConflict'));
        }

        /**
         * 分支变更事件（编辑/重生成/作废）落库后立即推送渲染层并广播给插件，
         * 与常规 Agent 事件走同样的推送与广播路径。
         */
        const emitBranchEvent = (agentEvent: NexusEvent): void => {
          const stored = events.append(agentEvent);
          if (!event.sender.isDestroyed()) {
            event.sender.send(IPC_CHANNELS.agentEvent, stored);
          }
          broadcastPluginEvent(stored);
          getPluginHost()?.emitEvent(stored);
        };

        let branchMessageId = parsed.data.editMessageId ?? parsed.data.regenerateMessageId;
        let isErrorRetry = false;
        if (branchMessageId) {
          const allEvents = events.list(session.id);
          let boundary = -1;
          if (parsed.data.regenerateMessageId && !parsed.data.editMessageId) {
            boundary = allEvents.findIndex(
              (item) =>
                item.type === 'message.completed' &&
                (item.payload as { messageId?: string }).messageId === branchMessageId
            );
            const role =
              boundary >= 0 && allEvents[boundary]?.type === 'message.completed'
                ? (allEvents[boundary]?.payload as { role?: string }).role
                : undefined;

            // 错误气泡没有持久化 message.completed；重新生成时回退到最后一条用户消息
            if (boundary < 0 || role !== 'assistant') {
              isErrorRetry = true;
              for (let index = allEvents.length - 1; index >= 0; index -= 1) {
                const item = allEvents[index];
                if (item?.type !== 'message.completed') continue;
                if ((item.payload as { role?: string }).role !== 'user') continue;
                boundary = index;
                branchMessageId = (item.payload as { messageId: string }).messageId;
                break;
              }
              if (boundary < 0) {
                return fail('SESSION_MESSAGE_NOT_FOUND', mt('ipc.sessionRetryMessageNotFound'));
              }
            }
          } else {
            boundary = allEvents.findIndex(
              (item) =>
                item.type === 'message.completed' &&
                (item.payload as { messageId?: string }).messageId === branchMessageId
            );
            if (boundary < 0) {
              return fail('SESSION_MESSAGE_NOT_FOUND', mt('ipc.sessionMessageNotFound'));
            }
            const target = allEvents[boundary];
            const role =
              target?.type === 'message.completed'
                ? (target.payload as { role?: string }).role
                : undefined;
            if (parsed.data.editMessageId && role !== 'user') {
              return fail('SESSION_MESSAGE_INVALID', mt('ipc.sessionMessageNotUser'));
            }
          }

          if (parsed.data.editMessageId) {
            emitBranchEvent(
              createNexusEvent({
                sessionId: session.id,
                seq: 1,
                type: 'message.edited',
                payload: {
                  messageId: branchMessageId,
                  content: parsed.data.prompt,
                  ...(parsed.data.references?.length ? { references: parsed.data.references } : {}),
                  ...(parsed.data.attachmentIds?.length
                    ? {
                        attachments: parsed.data.attachmentIds
                          .map((id) => attachments.get(id, session.id))
                          .filter((attachment): attachment is NonNullable<typeof attachment> =>
                            Boolean(attachment)
                          )
                      }
                    : {})
                }
              })
            );
          } else {
            const sourceMessageId = [...allEvents.slice(0, boundary)].reverse().find((item) => {
              if (item.type !== 'message.completed') return false;
              return (item.payload as { role?: string }).role === 'user';
            });
            emitBranchEvent(
              createNexusEvent({
                sessionId: session.id,
                seq: 1,
                type: 'message.regenerated',
                payload: {
                  messageId: parsed.data.regenerateMessageId ?? branchMessageId,
                  sourceMessageId: isErrorRetry
                    ? branchMessageId
                    : sourceMessageId?.type === 'message.completed'
                      ? (sourceMessageId.payload as { messageId: string }).messageId
                      : branchMessageId
                }
              })
            );
          }

          let supersedeStart = boundary;
          if (isErrorRetry) {
            supersedeStart = boundary + 1;
          } else if (parsed.data.editMessageId) {
            // 编辑：保留被编辑的用户消息本身（内容由 message.edited 就地更新），只清理其后的分支
            supersedeStart = boundary + 1;
          } else if (parsed.data.regenerateMessageId) {
            // 重新生成必须清理源用户消息之后的整个分支，包括此前被中断的 reasoning 尝试
            for (let index = boundary - 1; index >= 0; index -= 1) {
              const item = allEvents[index];
              if (
                item?.type === 'message.completed' &&
                (item.payload as { role?: string }).role === 'user'
              ) {
                supersedeStart = index + 1;
                break;
              }
            }
          }
          const superseded = collectSupersededMessageIds(allEvents.slice(supersedeStart));
          if (isErrorRetry && parsed.data.regenerateMessageId) {
            superseded.add(parsed.data.regenerateMessageId);
          }
          for (const messageId of superseded) {
            emitBranchEvent(
              createNexusEvent({
                sessionId: session.id,
                seq: 1,
                type: 'message.superseded',
                payload: {
                  messageId,
                  reason: parsed.data.editMessageId ? 'edited' : 'regenerated'
                }
              })
            );
          }
        }

        // 历史加载可能较慢（图片降采样、快照读取）；放到分支清理事件之后，
        // 保证重新生成/编辑时旧回复能立即从界面移除，而不是等历史构建完成。
        // 编辑时保留被编辑的用户消息，因此加载完整历史（由 message.superseded 排除旧回复）；
        // 重新生成/错误重试则截止到分支起点。
        const historyBoundary = parsed.data.editMessageId ? undefined : branchMessageId;
        const runHistory = await history.load(session.id, historyBoundary);

        const shouldGenerateTitle =
          session.titleSource === 'auto' && session.title === mt('session.defaultTitle');
        let titleGenerationStarted = false;
        /**
         * 自动标题会占用一次模型请求，推迟到首个输出或 Run 结束后再发起，避免抢首 token。
         * 显式调用 Skill（/skill-id …）时只用技能后的正文作为标题依据，避免标题带上 /skill-id 前缀；
         * 仅当该 id 确为已注册 Skill 时才剥离，与 Agent 的显式 Skill 识别保持一致。
         */
        const startTitleGeneration = async (): Promise<void> => {
          if (!shouldGenerateTitle || titleGenerationStarted) return;
          titleGenerationStarted = true;
          try {
            let subject = parsed.data.prompt.trim();
            const explicit = parseExplicitSkill(parsed.data.prompt);
            if (explicit) {
              const skill = await skills.read(explicit.id).catch(() => undefined);
              subject = resolveTitleSubject(parsed.data.prompt, explicit, skill?.name);
            }
            if (!subject) {
              subject = parsed.data.references?.map((reference) => reference.name).join(', ') ?? '';
            }
            const model = provider.models.find((item) => item.id === parsed.data.modelId);
            const { title, usage } = await generateSessionTitle(
              createAgentProvider(provider),
              parsed.data.modelId,
              subject,
              model ? buildModelExtraParams(model) : undefined
            );
            const updated = sessions.setAutoTitle(session.id, title);
            if (updated) broadcastSession(updated);
            if (usage) {
              events.append(
                createNexusEvent({
                  sessionId: session.id,
                  seq: 1,
                  type: 'usage.recorded',
                  payload: {
                    provider: provider.name,
                    model: parsed.data.modelId,
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    ...(usage.cost === undefined ? {} : { cost: usage.cost }),
                    auxiliary: true
                  }
                })
              );
            }
          } catch (error) {
            console.error('自动标题生成失败', error);
          }
        };

        const runId = randomUUID();
        const controller = new AbortController();
        const sender = event.sender;
        const senderId = sender.id;
        const onSenderDestroyed = (): void => {
          approvalService.cancelRun(runId);
          askUserService.cancelRun(runId);
          workspaceAuthService.cancelRun(runId);
          controller.abort();
        };
        sender.once('destroyed', onSenderDestroyed);
        const onAbort = (): void => workspaceAuthService.cancelRun(runId);
        controller.signal.addEventListener('abort', onAbort, { once: true });
        registerRun({ runId, sessionId: parsed.data.sessionId, senderId, controller });

        try {
          runs.create(runId, parsed.data.sessionId);
          sessions.setStatus(parsed.data.sessionId, 'running');
        } catch (error) {
          unregisterRun(runId);
          throw error;
        }

        let eventChain: Promise<void> = Promise.resolve();
        let terminalEventSent = false;

        const sendEvent = (payload: NexusEvent): void => {
          try {
            if (!sender.isDestroyed()) sender.send(IPC_CHANNELS.agentEvent, payload);
          } catch (error) {
            console.error('Agent 事件推送失败', error);
          }
        };

        /**
         * 先落库再推送；失败时仍推送原事件，避免 UI 卡住。
         */
        /**
         * 所有事件按统一队列发送；增量文本不落库，但必须排在已持久化事件之后。
         */
        const enqueueEvent = (agentEvent: NexusEvent): void => {
          eventChain = eventChain.then(() => {
            try {
              const stored = events.append(agentEvent);
              applyTerminalState(stored);
              sendEvent(stored);
              broadcastPluginEvent(stored);
              if (!stored.parentToolCallId || stored.type.startsWith('approval.')) {
                notifyAgentEvent(stored, sessions.get(stored.sessionId)?.title ?? 'Nexus');
              }
              getPluginHost()?.emitEvent(stored);
            } catch (error) {
              console.error('Agent 事件持久化失败', error);
              controller.abort();
              sendEvent({ ...agentEvent, persisted: false });
            }
          });
        };

        const applyTerminalState = (agentEvent: NexusEvent): void => {
          // 子代理消息与工具事件不能覆盖父 Run/会话状态；审批仍需让父会话感知阻塞
          if (agentEvent.parentToolCallId) {
            if (agentEvent.type === 'approval.requested') {
              runs.updateStatus(runId, 'waiting_approval');
              sessions.setStatus(parsed.data.sessionId, 'waiting_approval');
            } else if (
              agentEvent.type === 'approval.resolved' &&
              !approvalService.hasPendingForRun(runId)
            ) {
              runs.updateStatus(runId, 'running');
              sessions.setStatus(parsed.data.sessionId, 'running');
            }
            return;
          }
          if (agentEvent.type === 'run.completed') {
            runs.updateStatus(runId, 'succeeded');
            sessions.setStatus(parsed.data.sessionId, 'completed');
          } else if (agentEvent.type === 'run.failed') {
            // 可续跑失败（步数上限、输出超限、空回复、模型网络中断）标记为 interrupted 而非 failed，UI 提供「继续」
            const failure = agentEvent.payload as { error?: { code?: string } };
            const status = isRecoverableFailure(failure.error?.code) ? 'interrupted' : 'failed';
            runs.updateStatus(runId, status);
            sessions.setStatus(parsed.data.sessionId, status);
          } else if (agentEvent.type === 'run.cancelled') {
            runs.updateStatus(runId, 'cancelled');
            sessions.setStatus(parsed.data.sessionId, 'interrupted');
          } else if (agentEvent.type === 'approval.requested') {
            runs.updateStatus(runId, 'waiting_approval');
            sessions.setStatus(parsed.data.sessionId, 'waiting_approval');
          } else if (agentEvent.type === 'approval.resolved') {
            runs.updateStatus(runId, 'running');
            sessions.setStatus(parsed.data.sessionId, 'running');
          } else if (agentEvent.type === 'ask_user.requested') {
            runs.updateStatus(runId, 'waiting_user');
            sessions.setStatus(parsed.data.sessionId, 'waiting_user');
          } else if (agentEvent.type === 'ask_user.resolved') {
            runs.updateStatus(runId, 'running');
            sessions.setStatus(parsed.data.sessionId, 'running');
          }
        };

        let errorMessageSent = false;
        /**
         * 失败也写入普通助手消息，保证错误进入事件流、搜索与导出。
         */
        const enqueueFailure = (error: { code: string; message: string }): void => {
          enqueueEvent(
            createNexusEvent({
              sessionId: parsed.data.sessionId,
              runId,
              seq: 1,
              type: 'run.failed',
              payload: { error }
            })
          );
          if (errorMessageSent) return;
          errorMessageSent = true;
          enqueueEvent(
            createNexusEvent({
              sessionId: parsed.data.sessionId,
              seq: 1,
              type: 'message.completed',
              payload: {
                messageId: `error-${randomUUID()}`,
                role: 'assistant',
                // 可续跑的失败只展示友好文案，不暴露内部错误码
                content: isRecoverableFailure(error.code)
                  ? error.message
                  : [error.message, error.code].filter(Boolean).join('\n\n'),
                error: true
              }
            })
          );
        };

        const rootPaths = sessions.listRoots(session.id).map((root) => root.path);
        const unattended = parsed.data.unattended === true;
        agentService
          .run(
            {
              ...parsed.data,
              rootPaths,
              mode: session.mode
            },
            provider,
            {
              runId,
              history: runHistory,
              signal: controller.signal,
              terminalOwnerId: senderId,
              autoApprove: async (call) => {
                const policy = sessions.get(session.id)?.approvalPolicy ?? 'ask';
                if (policy === 'always') return true;
                // 无人值守：无人在场，所有审批自动放行（含网络与 MCP）；
                // 路径仍受 roots 限制、危险命令仍由 detectDangerousCommand 拦截
                if (unattended) return true;
                if (policy !== 'workspace') return false;
                return canAutoApproveWorkspace(
                  call.name,
                  call.arguments,
                  sessions.listRoots(session.id),
                  app.getPath('home')
                );
              },
              // 无人值守：无人在场，不弹审批/提问/目录授权；未自动放行的调用直接拒绝
              ...(unattended
                ? {}
                : {
                    approveTool: (call, _tool, approvalId) =>
                      approvalService.request(approvalId, runId, senderId, {
                        name: call.name,
                        input: call.arguments
                      }),
                    askUser: (requestId, _questions) =>
                      askUserService.request(requestId, runId, senderId)
                  }),
              // 运行中注入的用户引导：取走队列，由 agent-service 构建为 user 消息并写入事件
              takePendingInputs: () => takeRunInputs(runId),
              requestWorkspace: async (call) => {
                if (unattended) return undefined;
                if (sender.isDestroyed()) return undefined;
                const requestId = randomUUID();
                const suggestedPath = await workspacePathFromCall(call.name, call.input);
                if (!suggestedPath) return undefined;
                sender.send(IPC_CHANNELS.workspaceAuthorizationRequested, {
                  requestId,
                  sessionId: session.id,
                  suggestedPath,
                  toolName: call.name,
                  ...(call.id ? { toolCallId: call.id } : {}),
                  ...(call.parentToolCallId ? { parentToolCallId: call.parentToolCallId } : {})
                });
                try {
                  const path = await workspaceAuthService.request(
                    requestId,
                    runId,
                    senderId,
                    suggestedPath
                  );
                  if (!path) return undefined;
                  const roots = await sessions.addRoots(session.id, [path]);
                  if (!sender.isDestroyed()) {
                    sender.send(IPC_CHANNELS.sessionRootsChanged, session.id);
                  }
                  return roots.map((root) => root.path);
                } finally {
                  if (!sender.isDestroyed()) {
                    sender.send(IPC_CHANNELS.workspaceAuthorizationSettled, { requestId });
                  }
                }
              },
              onEvent: (agentEvent) => {
                // 子代理事件只持久化并推给 UI 嵌套渲染，不影响父级标题/失败/终止状态
                if (agentEvent.parentToolCallId) {
                  enqueueEvent(agentEvent);
                  return;
                }
                if (
                  !titleGenerationStarted &&
                  (agentEvent.type === 'message.delta' ||
                    agentEvent.type === 'message.reasoning.delta' ||
                    agentEvent.type === 'tool.requested' ||
                    agentEvent.type === 'run.completed' ||
                    agentEvent.type === 'run.failed' ||
                    agentEvent.type === 'run.cancelled')
                ) {
                  void startTitleGeneration();
                }
                if (
                  agentEvent.type === 'run.completed' ||
                  agentEvent.type === 'run.failed' ||
                  agentEvent.type === 'run.cancelled'
                ) {
                  terminalEventSent = true;
                }
                if (agentEvent.type === 'run.failed') {
                  const failure = agentEvent.payload as unknown as {
                    error: { code: string; message: string };
                  };
                  enqueueFailure(failure.error);
                  return;
                }
                enqueueEvent(agentEvent);
              }
            }
          )
          .then(() => undefined)
          .catch((error: unknown) => {
            console.error('Agent 运行失败', error);
            void startTitleGeneration();
            if (!terminalEventSent) {
              terminalEventSent = true;
              enqueueFailure({
                code: 'AGENT_RUN_FAILED',
                message: error instanceof Error ? error.message : mt('ipc.agentRunFailed')
              });
            }
          })
          .finally(async () => {
            await eventChain;
            sender.removeListener('destroyed', onSenderDestroyed);
            controller.signal.removeEventListener('abort', onAbort);
            approvalService.cancelRun(runId);
            askUserService.cancelRun(runId);
            workspaceAuthService.cancelRun(runId);
            unregisterRun(runId);
            try {
              const { terminalService } = await import('../services/terminal/terminal-service');
              await terminalService.closeIdleAiTerminals(parsed.data.sessionId, senderId);
            } catch (error) {
              console.error('清理 AI 终端失败', error);
            }
          });

        return ok({ runId });
      } catch (error) {
        console.error('Agent 启动失败', error);
        return fail(
          'AGENT_START_FAILED',
          error instanceof Error ? error.message : mt('ipc.agentStartFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.agentQueueInput,
    async (event, rawInput: unknown): Promise<Result<AgentQueueInputResult>> => {
      const parsed = agentQueueInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('AGENT_INVALID_INPUT', mt('ipc.agentRunInvalid'), parsed.error.flatten());
      }
      if (!sessions.get(parsed.data.sessionId)) {
        return fail(
          'SESSION_NOT_FOUND',
          mt('ipc.sessionNotFoundId', { id: parsed.data.sessionId })
        );
      }
      // 只允许发起该 Run 的窗口追加引导
      const run = getRunForSession(parsed.data.sessionId);
      if (!run || run.senderId !== event.sender.id) {
        return fail('SESSION_NOT_RUNNING', mt('ipc.sessionNotRunning'));
      }
      if (!enqueueRunInput(parsed.data.sessionId, parsed.data)) {
        return fail('SESSION_NOT_RUNNING', mt('ipc.sessionNotRunning'));
      }
      // 立即落一条用户消息事件，使引导在会话流中即时可见；
      // 循环取走队列时只注入上下文，不再重复发事件。
      const steerAttachments = (parsed.data.attachmentIds ?? [])
        .map((id) => attachments.get(id, parsed.data.sessionId))
        .filter((item): item is MessageAttachment => Boolean(item));
      const steerEvent = events.append(
        createNexusEvent({
          sessionId: parsed.data.sessionId,
          runId: run.runId,
          seq: 1,
          type: 'message.completed',
          payload: {
            messageId: randomUUID(),
            role: 'user',
            content: parsed.data.prompt,
            steer: true,
            ...(parsed.data.references?.length ? { references: parsed.data.references } : {}),
            ...(steerAttachments.length ? { attachments: steerAttachments } : {})
          }
        })
      );
      if (!event.sender.isDestroyed()) event.sender.send(IPC_CHANNELS.agentEvent, steerEvent);
      broadcastPluginEvent(steerEvent);
      getPluginHost()?.emitEvent(steerEvent);
      return ok({ queued: true });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.agentCancel,
    async (event, rawRunId: unknown): Promise<Result<AgentCancelResult>> => {
      if (typeof rawRunId !== 'string' || !rawRunId) {
        return fail('AGENT_INVALID_INPUT', mt('ipc.agentRunIdInvalid'));
      }

      const active = getRun(rawRunId);
      if (!active) return ok({ runId: rawRunId, cancelled: false });
      if (active.senderId !== event.sender.id) {
        return fail('AGENT_CANCEL_DENIED', mt('ipc.agentCancelDenied'));
      }

      cancelActiveRun(active);
      return ok({ runId: rawRunId, cancelled: true });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.agentCancelSession,
    async (event, rawSessionId: unknown): Promise<Result<AgentCancelResult>> => {
      if (typeof rawSessionId !== 'string' || !rawSessionId) {
        return fail('AGENT_INVALID_INPUT', mt('ipc.agentSessionIdInvalid'));
      }
      const active = getRunForSession(rawSessionId);
      if (!active) return fail('AGENT_NOT_RUNNING', mt('ipc.agentNotRunning'));
      if (active.senderId !== event.sender.id) {
        return fail('AGENT_CANCEL_DENIED', mt('ipc.agentCancelDenied'));
      }
      cancelActiveRun(active);
      return ok({ runId: active.runId, cancelled: true });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.agentAnswerUser,
    async (event, rawInput: unknown): Promise<Result<AskUserResolveResult>> => {
      const parsed = askUserResolveInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('ASK_USER_INVALID_INPUT', mt('ipc.agentAnswerInvalid'), parsed.error.flatten());
      }

      const resolved = askUserService.resolve(
        parsed.data.requestId,
        parsed.data.cancelled ? undefined : parsed.data.answers,
        event.sender.id
      );
      return ok({ requestId: parsed.data.requestId, resolved });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.approvalResolve,
    async (event, rawInput: unknown): Promise<Result<ApprovalResolveResult>> => {
      const parsed = approvalResolveInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail(
          'APPROVAL_INVALID_INPUT',
          mt('ipc.agentApprovalInvalid'),
          parsed.error.flatten()
        );
      }

      const resolved = approvalService.resolve(
        parsed.data.approvalId,
        parsed.data.approved,
        event.sender.id
      );
      return ok({ approvalId: parsed.data.approvalId, resolved });
    }
  );
};
