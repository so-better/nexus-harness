/**
 * 全局记忆 IPC：列出、创建、更新与删除长期记忆。
 */

import { mt } from '../i18n';
import { BrowserWindow, ipcMain } from 'electron';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import {
  memoryCreateInputSchema,
  memoryIdInputSchema,
  memorySettingsSchema,
  memoryUpdateInputSchema
} from '@shared/memory';
import type { MemoryItem, MemorySettings } from '@shared/memory';
import { fail, ok, type Result } from '@shared/ipc/result';
import { getDatabase } from '../services/storage/database';
import { MemoryService } from '../services/memory/memory-service';

/**
 * 注册记忆处理器；记忆是全局数据，不关联 session 或 workspace。
 */
export const registerMemoryIpc = (): void => {
  const service = new MemoryService(getDatabase());
  // 尝试补齐/重建索引，修复迁移时 FTS5 不可用或索引缺失
  service.rebuildIndex();
  const broadcast = (): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.memoryChanged);
    }
  };

  ipcMain.handle(IPC_CHANNELS.memoryList, (): Result<MemoryItem[]> => {
    try {
      return ok(service.list());
    } catch (error) {
      return fail(
        'MEMORY_READ_FAILED',
        error instanceof Error ? error.message : mt('ipc.memoryReadFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.memoryCreate,
    async (_event, rawInput: unknown): Promise<Result<MemoryItem>> => {
      const parsed = memoryCreateInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('MEMORY_INVALID_INPUT', mt('ipc.memoryInvalidInput'));
      try {
        const created = service.create(parsed.data);
        broadcast();
        return ok(created);
      } catch (error) {
        return fail(
          'MEMORY_CREATE_FAILED',
          error instanceof Error ? error.message : mt('ipc.memoryCreateFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.memoryUpdate,
    async (_event, rawInput: unknown): Promise<Result<MemoryItem>> => {
      const parsed = memoryUpdateInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('MEMORY_INVALID_INPUT', mt('ipc.memoryInvalidInput'));
      try {
        const updated = service.update(parsed.data);
        return updated ? ok(updated) : fail('MEMORY_NOT_FOUND', mt('ipc.memoryNotFound'));
      } catch (error) {
        return fail(
          'MEMORY_UPDATE_FAILED',
          error instanceof Error ? error.message : mt('ipc.memoryUpdateFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.memoryGetSettings, (): Result<MemorySettings> => {
    try {
      return ok(service.settings());
    } catch (error) {
      return fail(
        'MEMORY_SETTINGS_READ_FAILED',
        error instanceof Error ? error.message : mt('ipc.memorySettingsReadFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.memorySetSettings,
    async (_event, rawInput: unknown): Promise<Result<MemorySettings>> => {
      const parsed = memorySettingsSchema.safeParse(rawInput);
      if (!parsed.success)
        return fail('MEMORY_INVALID_INPUT', mt('ipc.memorySettingsInvalidInput'));
      try {
        const settings = service.updateSettings(parsed.data);
        broadcast();
        return ok(settings);
      } catch (error) {
        return fail(
          'MEMORY_SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.memorySettingsWriteFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.memoryRebuildIndex, (): Result<{ rebuilt: boolean }> => {
    try {
      return ok({ rebuilt: service.rebuildIndex() });
    } catch (error) {
      return fail(
        'MEMORY_REBUILD_FAILED',
        error instanceof Error ? error.message : mt('ipc.memoryRebuildFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.memoryDelete,
    async (_event, rawInput: unknown): Promise<Result<{ removed: boolean }>> => {
      const parsed = memoryIdInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('MEMORY_INVALID_INPUT', mt('ipc.memoryInvalidInput'));
      try {
        const removed = service.remove(parsed.data.id);
        if (removed) broadcast();
        return ok({ removed });
      } catch (error) {
        return fail(
          'MEMORY_DELETE_FAILED',
          error instanceof Error ? error.message : mt('ipc.memoryDeleteFailed')
        );
      }
    }
  );
};
