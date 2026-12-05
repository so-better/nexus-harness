/**
 * 会话 IPC：列表、创建、读取、重命名与删除。
 */

import { mt } from '../i18n';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NexusEvent } from '@shared/events';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import {
  sessionAddRootsInputSchema,
  sessionCreateInputSchema,
  sessionRemoveRootInputSchema,
  sessionExportInputSchema,
  sessionRenameInputSchema,
  sessionSetModeInputSchema,
  sessionSetApprovalPolicyInputSchema,
  sessionSetModelInputSchema,
  sessionSetPinnedInputSchema,
  type SessionClearAllResult,
  type SessionExportResult,
  type SessionRemoveResult,
  type SessionRoot,
  type SessionSearchResult,
  type SessionSummary
} from '@shared/ipc/contracts';
import { fail, ok, type Result } from '@shared/ipc/result';
import { getRunForSession, hasRunForSession } from '../services/agent/run-registry';
import { approvalService } from '../services/agent/approval-service';
import { canAutoApproveWorkspace } from '../services/agent/approval-policy';
import { FileService } from '../services/files/file-service';
import { createNexusEvent } from '@nexus/core';
import { EventStore } from '../services/session/event-store';
import { createSessionService } from '../services/session/create-session-service';
import { AttachmentService } from '../services/attachments/attachment-service';
import { searchSessions } from '../services/session/session-search';
import { getDatabase } from '../services/storage/database';
import { getAppDataPaths } from '../services/storage/paths';
import {
  buildSessionHtml,
  buildSessionMarkdown,
  buildSessionMetadataExport
} from '../services/session/export-service';
import { terminalService } from '../services/terminal/terminal-service';
import { getPluginHost } from '../services/plugins/plugin-host-instance';
import { broadcastPluginEvent } from '../services/plugins/plugin-events';

const exportMime = (format: 'markdown' | 'html' | 'pdf' | 'json'): string => {
  if (format === 'markdown') return 'text/markdown';
  if (format === 'html') return 'text/html';
  if (format === 'json') return 'application/json';
  return 'application/pdf';
};

/**
 * 删除会话对应的宿主沙箱目录；失败不阻断会话删除。
 */
const removeSandbox = async (sessionId: string): Promise<void> => {
  const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
  await rm(join(getAppDataPaths().sandbox, safeSession), {
    recursive: true,
    force: true
  }).catch(() => undefined);
};

/**
 * 注册会话相关 IPC；数据库在 app ready 后已初始化。
 */
export const registerSessionIpc = (): void => {
  const db = getDatabase();
  const events = new EventStore(db);
  const sessions = createSessionService(db, events);
  const attachments = new AttachmentService(db);
  const files = new FileService(db);

  ipcMain.handle(
    IPC_CHANNELS.sessionEvents,
    async (_event, rawId: unknown): Promise<Result<NexusEvent[]>> => {
      if (typeof rawId !== 'string' || !rawId) {
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionIdInvalid'));
      }
      if (!sessions.get(rawId)) {
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: rawId }));
      }

      try {
        return ok(events.list(rawId));
      } catch (error) {
        return fail(
          'SESSION_EVENTS_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionEventsFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionSearch,
    async (_event, rawQuery: unknown): Promise<Result<SessionSearchResult[]>> => {
      if (typeof rawQuery !== 'string') {
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionSearchQueryInvalid'));
      }

      try {
        return ok(searchSessions(db, rawQuery));
      } catch (error) {
        return fail(
          'SESSION_SEARCH_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionSearchFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.sessionList, async (): Promise<Result<SessionSummary[]>> => {
    try {
      return ok(sessions.list());
    } catch (error) {
      return fail(
        'SESSION_LIST_FAILED',
        error instanceof Error ? error.message : mt('ipc.sessionListFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.sessionCreate,
    async (_event, rawInput: unknown): Promise<Result<SessionSummary>> => {
      const parsed = sessionCreateInputSchema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        return fail(
          'SESSION_INVALID_INPUT',
          mt('ipc.sessionCreateInvalid'),
          parsed.error.flatten()
        );
      }

      try {
        return ok(sessions.create(parsed.data));
      } catch (error) {
        return fail(
          'SESSION_CREATE_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionCreateFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionGet,
    async (_event, rawId: unknown): Promise<Result<SessionSummary>> => {
      if (typeof rawId !== 'string' || !rawId)
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionIdInvalid'));

      const session = sessions.get(rawId);
      return session
        ? ok(session)
        : fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: rawId }));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionRename,
    async (_event, rawInput: unknown): Promise<Result<SessionSummary>> => {
      const parsed = sessionRenameInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail(
          'SESSION_INVALID_INPUT',
          mt('ipc.sessionRenameInvalid'),
          parsed.error.flatten()
        );
      }

      if (!sessions.get(parsed.data.id)) {
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: parsed.data.id }));
      }

      try {
        return ok(sessions.rename(parsed.data));
      } catch (error) {
        return fail(
          'SESSION_RENAME_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionRenameFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.sessionClearAll, async (): Promise<Result<SessionClearAllResult>> => {
    const items = sessions.list();
    const busy = items.find((session) => hasRunForSession(session.id));
    if (busy) return fail('SESSION_BUSY', mt('ipc.sessionBusyWithRun', { id: busy.id }));

    try {
      const result = sessions.removeAll();
      for (const session of items) {
        terminalService.closeBySession(session.id);
        await attachments.removeBySession(session.id).catch(() => undefined);
        await removeSandbox(session.id);
      }
      return ok(result);
    } catch (error) {
      return fail(
        'SESSION_CLEAR_FAILED',
        error instanceof Error ? error.message : mt('ipc.sessionClearFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.sessionSetPinned,
    async (_event, rawInput: unknown): Promise<Result<SessionSummary>> => {
      const parsed = sessionSetPinnedInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionPinInvalid'), parsed.error.flatten());
      }
      if (!sessions.get(parsed.data.id)) {
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: parsed.data.id }));
      }

      try {
        return ok(sessions.setPinned(parsed.data.id, parsed.data.pinned));
      } catch (error) {
        return fail(
          'SESSION_PIN_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionPinFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionSetModel,
    async (_event, rawInput: unknown): Promise<Result<SessionSummary>> => {
      const parsed = sessionSetModelInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionModelInvalid'), parsed.error.flatten());
      }
      if (!sessions.get(parsed.data.id)) {
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: parsed.data.id }));
      }

      try {
        return ok(sessions.setModel(parsed.data));
      } catch (error) {
        return fail(
          'SESSION_MODEL_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionModelFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionSetMode,
    async (_event, rawInput: unknown): Promise<Result<SessionSummary>> => {
      const parsed = sessionSetModeInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionModeInvalid'), parsed.error.flatten());
      }
      if (!sessions.get(parsed.data.id)) {
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: parsed.data.id }));
      }
      if (hasRunForSession(parsed.data.id)) {
        return fail('SESSION_BUSY', mt('ipc.sessionBusyWithRun', { id: parsed.data.id }));
      }

      try {
        return ok(sessions.setMode(parsed.data));
      } catch (error) {
        return fail(
          'SESSION_MODE_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionModeFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionSetApprovalPolicy,
    async (_event, rawInput: unknown): Promise<Result<SessionSummary>> => {
      const parsed = sessionSetApprovalPolicyInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail(
          'SESSION_INVALID_INPUT',
          mt('ipc.sessionApprovalPolicyInvalid'),
          parsed.error.flatten()
        );
      }
      if (!sessions.get(parsed.data.id)) {
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: parsed.data.id }));
      }
      if (
        parsed.data.approvalPolicy === 'workspace' &&
        sessions.listRoots(parsed.data.id).length === 0
      ) {
        return fail('SESSION_WORKSPACE_REQUIRED', mt('ipc.sessionWorkspaceRequired'));
      }
      try {
        const summary = sessions.setApprovalPolicy(parsed.data);
        // 运行中切换策略：对当前挂起的审批按新策略放开（always 全放，workspace 仅工作区内）
        const run = getRunForSession(parsed.data.id);
        if (
          run &&
          (parsed.data.approvalPolicy === 'always' || parsed.data.approvalPolicy === 'workspace')
        ) {
          const policy = parsed.data.approvalPolicy;
          const roots = sessions.listRoots(parsed.data.id);
          const home = app.getPath('home');
          await approvalService.resolveEligibleForRun(run.runId, async (pending) => {
            if (policy === 'always') return true;
            if (!pending.toolName) return false;
            return canAutoApproveWorkspace(pending.toolName, pending.toolInput, roots, home);
          });
        }
        return ok(summary);
      } catch (error) {
        return fail(
          'SESSION_APPROVAL_POLICY_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionApprovalPolicyFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionRoots,
    async (_event, rawId: unknown): Promise<Result<SessionRoot[]>> => {
      if (typeof rawId !== 'string' || !rawId) {
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionIdInvalid'));
      }
      if (!sessions.get(rawId))
        return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFoundId', { id: rawId }));
      return ok(sessions.listRoots(rawId));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionAddRoots,
    async (_event, rawInput: unknown): Promise<Result<SessionRoot[]>> => {
      const parsed = sessionAddRootsInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail(
          'SESSION_INVALID_INPUT',
          mt('ipc.sessionAddRootsInvalid'),
          parsed.error.flatten()
        );
      }
      if (!sessions.get(parsed.data.sessionId)) {
        return fail(
          'SESSION_NOT_FOUND',
          mt('ipc.sessionNotFoundId', { id: parsed.data.sessionId })
        );
      }
      // 运行中锁定工作区：Run 的 scope 在启动时快照，中途切换/撤销会造成工具集与审批判定不一致
      if (hasRunForSession(parsed.data.sessionId)) {
        return fail('SESSION_RUNNING', mt('ipc.sessionWorkspaceLocked'));
      }

      try {
        return ok(await sessions.addRoots(parsed.data.sessionId, parsed.data.paths));
      } catch (error) {
        const code =
          error instanceof Error && 'code' in error && error.code === 'ENOENT'
            ? 'ROOT_NOT_FOUND'
            : 'ROOT_ADD_FAILED';
        return fail(code, error instanceof Error ? error.message : mt('ipc.sessionAddRootFailed'));
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionRemoveRoot,
    async (_event, rawInput: unknown): Promise<Result<SessionRoot[]>> => {
      const parsed = sessionRemoveRootInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail(
          'SESSION_INVALID_INPUT',
          mt('ipc.sessionRemoveRootInvalid'),
          parsed.error.flatten()
        );
      }
      if (!sessions.get(parsed.data.sessionId)) {
        return fail(
          'SESSION_NOT_FOUND',
          mt('ipc.sessionNotFoundId', { id: parsed.data.sessionId })
        );
      }
      if (hasRunForSession(parsed.data.sessionId)) {
        return fail('SESSION_RUNNING', mt('ipc.sessionWorkspaceLocked'));
      }
      return ok(sessions.removeRoot(parsed.data.sessionId, parsed.data.rootId));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionExport,
    async (event, rawInput: unknown): Promise<Result<SessionExportResult>> => {
      const parsed = sessionExportInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('SESSION_INVALID_INPUT', mt('ipc.sessionExportInvalid'));
      const session = sessions.get(parsed.data.sessionId);
      if (!session) return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFound'));

      const title = session.title.replace(/[\\/:*?"<>|]/g, '_') || 'session';
      const extension = parsed.data.format === 'markdown' ? 'md' : parsed.data.format;
      const window = BrowserWindow.fromWebContents(event.sender);
      const result = window
        ? await dialog.showSaveDialog(window, {
            title: mt('dialog.exportSession'),
            defaultPath: `${title}.${extension}`
          })
        : await dialog.showSaveDialog({
            title: mt('dialog.exportSession'),
            defaultPath: `${title}.${extension}`
          });
      if (result.canceled || !result.filePath) return ok({ saved: false });

      const sessionEvents = events.list(session.id);
      try {
        let content: string | Buffer;
        if (parsed.data.format === 'markdown') {
          content = buildSessionMarkdown(session, sessionEvents);
        } else if (parsed.data.format === 'json') {
          content = buildSessionMetadataExport(session, sessionEvents);
        } else {
          const html = buildSessionHtml(session, sessionEvents);
          if (parsed.data.format === 'html') {
            content = html;
          } else {
            const renderer = new BrowserWindow({
              show: false,
              width: 1000,
              height: 800,
              webPreferences: { sandbox: true, backgroundThrottling: false }
            });
            const temporaryDirectory = await mkdtemp(join(tmpdir(), 'nexus-export-'));
            const temporaryHtml = join(temporaryDirectory, 'session.html');
            try {
              await writeFile(temporaryHtml, html, 'utf8');
              await renderer.loadFile(temporaryHtml);
              content = await renderer.webContents.printToPDF({
                printBackground: true,
                pageSize: 'A4'
              });
            } finally {
              renderer.destroy();
              await rm(temporaryDirectory, { recursive: true, force: true });
            }
          }
        }
        const stored = await files.saveExport({
          sessionId: session.id,
          name: `${title}.${extension}`,
          mime: exportMime(parsed.data.format),
          content,
          source: 'generated'
        });
        await files.saveAs(stored.id, session.id, result.filePath);
        const exportedEvent = events.append(
          createNexusEvent({
            sessionId: session.id,
            seq: 1,
            type: 'session.exported',
            payload: {
              sessionId: session.id,
              format: parsed.data.format,
              fileId: stored.id
            }
          })
        );
        getPluginHost()?.emitEvent(exportedEvent);
        broadcastPluginEvent(exportedEvent);
        return ok({ saved: true, path: result.filePath, fileId: stored.id });
      } catch (error) {
        return fail(
          'SESSION_EXPORT_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionExportFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionRemove,
    async (_event, rawId: unknown): Promise<Result<SessionRemoveResult>> => {
      if (typeof rawId !== 'string' || !rawId)
        return fail('SESSION_INVALID_INPUT', mt('ipc.sessionIdInvalid'));

      if (hasRunForSession(rawId)) {
        return fail('SESSION_BUSY', mt('ipc.sessionBusyWithRun', { id: rawId }));
      }

      try {
        sessions.remove(rawId);
        terminalService.closeBySession(rawId);
        await attachments.removeBySession(rawId).catch(() => undefined);
        await removeSandbox(rawId);
        return ok({ id: rawId });
      } catch (error) {
        return fail(
          'SESSION_REMOVE_FAILED',
          error instanceof Error ? error.message : mt('ipc.sessionRemoveFailed')
        );
      }
    }
  );
};
