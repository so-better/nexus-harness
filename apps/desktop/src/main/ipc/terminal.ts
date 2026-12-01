/**
 * 内置终端 IPC：创建、输入、调整尺寸、关闭与事件广播。
 */

import { mt } from '../i18n';
import { BrowserWindow, clipboard, dialog, ipcMain } from 'electron';
import type { OpenDialogOptions } from 'electron';
import { statSync } from 'node:fs';
import { createNexusEvent } from '@nexus/core';
import { isBareShellName } from '@nexus/runtime-utils';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import {
  terminalAiAccessInputSchema,
  terminalBusyInputSchema,
  terminalSettingsSchema,
  terminalCloseInputSchema,
  terminalCreateInputSchema,
  terminalResizeInputSchema,
  terminalWriteInputSchema,
  type TerminalEvent
} from '@shared/ipc/contracts';
import { fail, ok, type Result } from '@shared/ipc/result';
import { getDatabase } from '../services/storage/database';
import { EventStore } from '../services/session/event-store';
import { createSessionService } from '../services/session/create-session-service';
import { terminalService } from '../services/terminal/terminal-service';
import { loadTerminalSettings } from '../services/settings/terminal-settings';
import { applyTerminalSettings } from '../services/settings/terminal-settings-service';
import { resolveTerminalCwd } from '../services/terminal/terminal-cwd';

/**
 * 注册终端通道；终端事件只广播，不持久化到聊天事件流。
 */
export const registerTerminalIpc = (): void => {
  const db = getDatabase();
  const events = new EventStore(db);
  const sessions = createSessionService(db, events);

  terminalService.onEvent((event: TerminalEvent) => {
    try {
      if (event.type === 'created') {
        events.append(
          createNexusEvent({
            sessionId: event.terminal.sessionId,
            seq: 1,
            type: 'terminal.opened',
            payload: {
              terminalId: event.terminal.id,
              sessionId: event.terminal.sessionId,
              cwd: event.terminal.cwd,
              pid: event.terminal.pid,
              shell: event.terminal.shell
            }
          })
        );
      } else if (event.type === 'closed') {
        events.append(
          createNexusEvent({
            sessionId: event.sessionId,
            seq: 1,
            type: 'terminal.closed',
            payload: { terminalId: event.id, sessionId: event.sessionId }
          })
        );
      }
    } catch (error) {
      console.error('终端生命周期事件写入失败', error);
    }

    const id = event.type === 'created' || event.type === 'updated' ? event.terminal.id : event.id;
    const ownerId = terminalService.ownerOf(id);
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue;
      if (ownerId !== undefined && window.webContents.id !== ownerId) continue;
      window.webContents.send(IPC_CHANNELS.terminalEvent, event);
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.terminalList,
    (event): Result<ReturnType<typeof terminalService.list>> =>
      ok(terminalService.list(event.sender.id))
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalCreate,
    async (
      event,
      rawInput: unknown
    ): Promise<Result<ReturnType<typeof terminalService.create>>> => {
      const parsed = terminalCreateInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalInvalidInput'));
      const session = sessions.get(parsed.data.sessionId);
      if (!session) return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFound'));
      const root = sessions.listRoots(session.id).find((item) => item.kind === 'directory');
      let cwd = resolveTerminalCwd(root?.path);
      if (parsed.data.cwd) {
        try {
          if (!statSync(parsed.data.cwd).isDirectory()) {
            return fail('TERMINAL_INVALID_CWD', mt('ipc.terminalInvalidCwd'));
          }
          cwd = parsed.data.cwd;
        } catch {
          return fail('TERMINAL_INVALID_CWD', mt('ipc.terminalCwdMissing'));
        }
      }
      const settings = await loadTerminalSettings();
      try {
        return ok(
          terminalService.create({
            sessionId: session.id,
            cwd,
            shell: settings.shell,
            ...(parsed.data.cols === undefined ? {} : { cols: parsed.data.cols }),
            ...(parsed.data.rows === undefined ? {} : { rows: parsed.data.rows }),
            source: 'user',
            ownerId: event.sender.id
          })
        );
      } catch (error) {
        return fail(
          'TERMINAL_CREATE_FAILED',
          error instanceof Error ? error.message : mt('ipc.terminalCreateFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalSelectDirectory,
    async (event): Promise<Result<{ path?: string }>> => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const options: OpenDialogOptions = {
        title: mt('dialog.selectTerminalCwd'),
        properties: ['openDirectory', 'createDirectory']
      };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return ok(result.canceled || !result.filePaths[0] ? {} : { path: result.filePaths[0] });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalSelectShell,
    async (event): Promise<Result<{ path?: string }>> => {
      const window = BrowserWindow.fromWebContents(event.sender);
      const options: OpenDialogOptions = {
        title: mt('dialog.selectShell'),
        properties: ['openFile', 'showHiddenFiles']
      };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return ok(result.canceled || !result.filePaths[0] ? {} : { path: result.filePaths[0] });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalCurrentDirectory,
    async (event, id: unknown): Promise<Result<{ cwd: string | null }>> => {
      if (typeof id !== 'string' || !terminalService.isOwnedBy(id, event.sender.id)) {
        return fail('TERMINAL_ACCESS_DENIED', mt('ipc.terminalAccessDenied'));
      }
      return ok({ cwd: await terminalService.currentDirectory(id) });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalUpdateTitle,
    (event, rawInput: unknown): Result<{ ok: boolean }> => {
      if (!rawInput || typeof rawInput !== 'object') {
        return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalTitleInvalid'));
      }
      const { id, title, custom } = rawInput as {
        id?: unknown;
        title?: unknown;
        custom?: unknown;
      };
      if (
        typeof id !== 'string' ||
        typeof title !== 'string' ||
        !terminalService.isOwnedBy(id, event.sender.id)
      ) {
        return fail('TERMINAL_ACCESS_DENIED', mt('ipc.terminalModifyDenied'));
      }
      return ok({ ok: terminalService.updateTitle(id, title, custom === true) });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalReorder,
    (event, rawIds: unknown): Result<{ ok: boolean }> => {
      if (!Array.isArray(rawIds) || rawIds.some((id) => typeof id !== 'string')) {
        return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalOrderInvalid'));
      }
      return ok({ ok: terminalService.reorder(event.sender.id, rawIds) });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalSetAiAccess,
    (event, rawInput: unknown): Result<{ ok: boolean }> => {
      const parsed = terminalAiAccessInputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalAccessInvalid'));
      }
      if (!terminalService.isOwnedBy(parsed.data.id, event.sender.id)) {
        return fail('TERMINAL_ACCESS_DENIED', mt('ipc.terminalModifyDenied'));
      }
      return ok({ ok: terminalService.setAiAccess(parsed.data.id, parsed.data.allowed) });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalGetSettings,
    async (): Promise<Result<Awaited<ReturnType<typeof loadTerminalSettings>>>> =>
      ok(await loadTerminalSettings())
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalGetShellInfo,
    async (): Promise<Result<ReturnType<typeof terminalService.getShellInfo>>> => {
      const settings = await loadTerminalSettings();
      return ok(terminalService.getShellInfo(settings.shell));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalGetAiShellInfo,
    async (): Promise<Result<ReturnType<typeof terminalService.getAiShellInfo>>> => {
      const settings = await loadTerminalSettings();
      return ok(terminalService.getAiShellInfo(settings.aiShell));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalSetSettings,
    async (
      _event,
      rawSettings: unknown
    ): Promise<Result<Awaited<ReturnType<typeof applyTerminalSettings>>>> => {
      const parsed = terminalSettingsSchema.safeParse(rawSettings);
      if (!parsed.success)
        return fail('TERMINAL_SETTINGS_INVALID', mt('ipc.terminalSettingsInvalid'));
      if (parsed.data.shell) {
        try {
          if (!statSync(parsed.data.shell).isFile()) {
            return fail('TERMINAL_SETTINGS_INVALID', mt('ipc.terminalShellPathMissing'));
          }
        } catch {
          return fail('TERMINAL_SETTINGS_INVALID', mt('ipc.terminalShellPathMissing'));
        }
      }
      // AI shell 的路径形态需真实存在；裸命令名交由系统 PATH 解析，跳过校验
      if (parsed.data.aiShell && !isBareShellName(parsed.data.aiShell)) {
        try {
          if (!statSync(parsed.data.aiShell).isFile()) {
            return fail('TERMINAL_SETTINGS_INVALID', mt('ipc.terminalAiShellPathMissing'));
          }
        } catch {
          return fail('TERMINAL_SETTINGS_INVALID', mt('ipc.terminalAiShellPathMissing'));
        }
      }
      try {
        return ok(await applyTerminalSettings(parsed.data));
      } catch (error) {
        return fail(
          'TERMINAL_SETTINGS_FAILED',
          error instanceof Error ? error.message : mt('ipc.terminalSettingsFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.terminalReadClipboard, async (): Promise<Result<string>> =>
    ok(await clipboard.readText())
  );
  ipcMain.handle(
    IPC_CHANNELS.terminalWriteClipboard,
    (_event, text: unknown): Result<{ ok: boolean }> => {
      if (typeof text !== 'string')
        return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalClipboardInvalid'));
      clipboard.writeText(text);
      return ok({ ok: true });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalBusy,
    async (event, rawInput: unknown): Promise<Result<{ busy: string[] }>> => {
      const parsed = terminalBusyInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalInvalidInput'));
      const ids = parsed.data.ids.filter((id) => terminalService.isOwnedBy(id, event.sender.id));
      try {
        const flags = await Promise.all(
          ids.map(async (id) => ((await terminalService.isBusy(id)) ? id : undefined))
        );
        return ok({ busy: flags.filter((id): id is string => Boolean(id)) });
      } catch (error) {
        return fail(
          'TERMINAL_OPERATION_FAILED',
          error instanceof Error ? error.message : mt('ipc.terminalStatusFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalWrite,
    (event, rawInput: unknown): Result<{ ok: boolean }> => {
      const parsed = terminalWriteInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalInputInvalid'));
      if (!terminalService.isOwnedBy(parsed.data.id, event.sender.id)) {
        return fail('TERMINAL_ACCESS_DENIED', mt('ipc.terminalOperationDenied'));
      }
      try {
        return ok({ ok: terminalService.write(parsed.data.id, parsed.data.data, true) });
      } catch (error) {
        return fail(
          'TERMINAL_OPERATION_FAILED',
          error instanceof Error ? error.message : mt('ipc.terminalWriteFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalResize,
    (event, rawInput: unknown): Result<{ ok: boolean }> => {
      const parsed = terminalResizeInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalSizeInvalid'));
      if (!terminalService.isOwnedBy(parsed.data.id, event.sender.id)) {
        return fail('TERMINAL_ACCESS_DENIED', mt('ipc.terminalOperationDenied'));
      }
      try {
        return ok({
          ok: terminalService.resize(parsed.data.id, parsed.data.cols, parsed.data.rows)
        });
      } catch (error) {
        return fail(
          'TERMINAL_OPERATION_FAILED',
          error instanceof Error ? error.message : mt('ipc.terminalResizeFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalClose,
    (event, rawInput: unknown): Result<{ closed: boolean }> => {
      const parsed = terminalCloseInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('TERMINAL_INVALID_INPUT', mt('ipc.terminalInvalidInput'));
      if (!terminalService.isOwnedBy(parsed.data.id, event.sender.id)) {
        return fail('TERMINAL_ACCESS_DENIED', mt('ipc.terminalOperationDenied'));
      }
      try {
        return ok({ closed: terminalService.close(parsed.data.id) });
      } catch (error) {
        return fail(
          'TERMINAL_OPERATION_FAILED',
          error instanceof Error ? error.message : mt('ipc.terminalCloseFailed')
        );
      }
    }
  );
};
