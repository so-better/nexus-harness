/**
 * 更新检查 IPC：手动/自动检查更新与自动检查开关。
 */

import { ipcMain } from 'electron';
import { mt } from '../i18n';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import { fail, ok, type Result } from '@shared/ipc/result';
import type { UpdateCheckResult } from '@shared/ipc/contracts';
import { checkForUpdate } from '../services/update/update-checker';
import { loadUpdateAutoCheck, saveUpdateAutoCheck } from '../services/update/update-settings';

/**
 * 注册更新检查处理器。
 */
export const registerUpdateIpc = (): void => {
  ipcMain.handle(IPC_CHANNELS.updateCheck, async (): Promise<Result<UpdateCheckResult>> => {
    try {
      return ok(await checkForUpdate());
    } catch {
      // 网络或清单解析失败统一转为可展示错误，不暴露内部细节
      return fail('UPDATE_CHECK_FAILED', mt('ipc.updateCheckFailed'));
    }
  });

  ipcMain.handle(IPC_CHANNELS.updateGetAutoCheck, async (): Promise<Result<boolean>> => {
    try {
      return ok(await loadUpdateAutoCheck());
    } catch {
      return fail('UPDATE_SETTINGS_READ_FAILED', mt('ipc.updateSettingsReadFailed'));
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.updateSetAutoCheck,
    async (_event, rawEnabled: unknown): Promise<Result<boolean>> => {
      if (typeof rawEnabled !== 'boolean') {
        return fail('UPDATE_SETTINGS_INVALID_INPUT', mt('ipc.updateSettingsInvalid'));
      }
      try {
        await saveUpdateAutoCheck(rawEnabled);
        return ok(rawEnabled);
      } catch {
        return fail('UPDATE_SETTINGS_WRITE_FAILED', mt('ipc.updateSettingsWriteFailed'));
      }
    }
  );
};
