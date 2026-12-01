/**
 * 设置 IPC：开机自启、缓存统计与清理。
 */

import { mt } from '../i18n';
import { BrowserWindow, dialog, ipcMain, session } from 'electron';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import {
  cacheInfoSchema,
  cacheTargetSchema,
  languageSchema,
  notificationBadgeStyleSchema,
  agentSettingsSchema,
  shortcutOverridesSchema,
  type AgentSettings,
  type AppLanguage,
  type CacheInfo,
  type NotificationBadgeStyle,
  type ShortcutOverrides
} from '@shared/ipc/contracts';
import {
  pluginSkinSelectionSchema,
  pluginStartupSelectionSchema,
  type PluginSkinSelection,
  type PluginStartupSelection
} from '@shared/plugin';
import { fail, ok, type Result } from '@shared/ipc/result';
import { imageSettingsSchema, type ImageSettings } from '@shared/image';
import { searchSettingsSchema, type SearchSettings } from '@shared/search';
import {
  applyAutoLaunch,
  loadAutoLaunch,
  saveAutoLaunch
} from '../services/settings/startup-settings';
import { loadLanguage, saveLanguage } from '../services/settings/language-settings';
import { loadAgentSettings, saveAgentSettings } from '../services/settings/agent-settings';
import {
  loadShortcutOverrides,
  saveShortcutOverrides
} from '../services/settings/shortcut-settings';
import {
  setNotificationLanguage,
  setNotificationBadgeStyle
} from '../services/notifications/notification-service';
import {
  loadNotificationBadge,
  saveNotificationBadge
} from '../services/settings/notification-settings';
import { loadSkinSelection } from '../services/settings/skin-settings';
import { applySkinSelection } from '../services/settings/skin-service';
import { loadStartupSelection } from '../services/settings/startup-animation-settings';
import { applyStartupSelection } from '../services/settings/startup-animation-service';
import { loadImageSettings, saveImageSettings } from '../services/settings/image-settings';
import { loadSearchSettings, saveSearchSettings } from '../services/settings/search-settings';
import { clearCache, getCacheInfo } from '../services/cache/cache-service';
import { getAppDataPaths, getMcpWorkdirPath } from '../services/storage/paths';
import { getMcpService } from '../services/mcp/mcp-service-instance';
import { hasActiveRuns } from '../services/agent/run-registry';
import { getDatabase } from '../services/storage/database';
import { createBackup, getBackupStatus, stageBackup } from '../services/settings/backup-service';

/**
 * 注册设置与缓存处理器。
 */
export const registerSettingsIpc = (): void => {
  const db = getDatabase();
  const paths = getAppDataPaths();

  ipcMain.handle(IPC_CHANNELS.settingsGetAutoLaunch, async (): Promise<Result<boolean>> => {
    try {
      return ok(await loadAutoLaunch());
    } catch (error) {
      return fail(
        'SETTINGS_READ_FAILED',
        error instanceof Error ? error.message : mt('ipc.settingsReadFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.settingsSetAutoLaunch,
    async (_event, rawEnabled: unknown): Promise<Result<boolean>> => {
      if (typeof rawEnabled !== 'boolean') {
        return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsAutoLaunchInvalid'));
      }

      try {
        const applied = applyAutoLaunch(rawEnabled);
        await saveAutoLaunch(applied);
        return ok(applied);
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsWriteFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.settingsGetAgent, async (): Promise<Result<AgentSettings>> => {
    try {
      return ok(await loadAgentSettings());
    } catch (error) {
      return fail(
        'SETTINGS_READ_FAILED',
        error instanceof Error ? error.message : mt('ipc.settingsReadAgentFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.settingsSetAgent,
    async (_event, rawInput: unknown): Promise<Result<AgentSettings>> => {
      const parsed = agentSettingsSchema.safeParse(rawInput);
      if (!parsed.success) return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsAgentInvalid'));
      try {
        return ok(await saveAgentSettings(parsed.data));
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveAgentFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsGetShortcuts,
    async (): Promise<Result<ShortcutOverrides>> => {
      try {
        return ok(await loadShortcutOverrides());
      } catch (error) {
        return fail(
          'SETTINGS_READ_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsReadShortcutsFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsSetShortcuts,
    async (_event, rawInput: unknown): Promise<Result<ShortcutOverrides>> => {
      const parsed = shortcutOverridesSchema.safeParse(rawInput);
      if (!parsed.success)
        return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsShortcutsInvalid'));
      try {
        const saved = await saveShortcutOverrides(parsed.data);
        for (const window of BrowserWindow.getAllWindows()) {
          window.webContents.send(IPC_CHANNELS.settingsShortcutsChanged, saved);
        }
        return ok(saved);
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveShortcutsFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.settingsGetLanguage, async (): Promise<Result<AppLanguage>> => {
    try {
      return ok(await loadLanguage());
    } catch (error) {
      return fail(
        'SETTINGS_READ_FAILED',
        error instanceof Error ? error.message : mt('ipc.settingsReadLanguageFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.settingsSetLanguage,
    async (_event, rawLanguage: unknown): Promise<Result<AppLanguage>> => {
      const parsed = languageSchema.safeParse(rawLanguage);
      if (!parsed.success) return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsLanguageInvalid'));

      try {
        await saveLanguage(parsed.data);
        setNotificationLanguage(parsed.data);
        return ok(parsed.data);
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveLanguageFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsGetNotificationBadge,
    async (): Promise<Result<NotificationBadgeStyle>> => {
      try {
        return ok(await loadNotificationBadge());
      } catch (error) {
        return fail(
          'SETTINGS_READ_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsReadNotificationFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsSetNotificationBadge,
    async (_event, rawStyle: unknown): Promise<Result<NotificationBadgeStyle>> => {
      const parsed = notificationBadgeStyleSchema.safeParse(rawStyle);
      if (!parsed.success)
        return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsNotificationBadgeInvalid'));
      try {
        const saved = await saveNotificationBadge(parsed.data);
        setNotificationBadgeStyle(saved);
        return ok(saved);
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveNotificationFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.settingsGetImage, async (): Promise<Result<ImageSettings | null>> => {
    try {
      return ok(await loadImageSettings());
    } catch (error) {
      return fail(
        'SETTINGS_READ_FAILED',
        error instanceof Error ? error.message : mt('ipc.settingsReadImageFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.settingsSetImage,
    async (_event, rawValue: unknown): Promise<Result<ImageSettings>> => {
      const parsed = imageSettingsSchema.safeParse(rawValue);
      if (!parsed.success) return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsImageInvalid'));
      try {
        return ok(await saveImageSettings(parsed.data));
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveImageFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsGetSearch,
    async (): Promise<Result<SearchSettings | null>> => {
      try {
        return ok(await loadSearchSettings());
      } catch (error) {
        return fail(
          'SETTINGS_READ_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsReadSearchFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsSetSearch,
    async (_event, rawValue: unknown): Promise<Result<SearchSettings>> => {
      const parsed = searchSettingsSchema.safeParse(rawValue);
      if (!parsed.success) return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsSearchInvalid'));
      try {
        return ok(await saveSearchSettings(parsed.data));
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveSearchFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsGetSkin,
    async (): Promise<Result<PluginSkinSelection | null>> => {
      try {
        return ok(await loadSkinSelection());
      } catch (error) {
        return fail(
          'SETTINGS_READ_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsReadSkinFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsSetSkin,
    async (_event, rawSelection: unknown): Promise<Result<PluginSkinSelection | null>> => {
      if (rawSelection !== null && !pluginSkinSelectionSchema.safeParse(rawSelection).success) {
        return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsSkinInvalid'));
      }
      try {
        return ok(await applySkinSelection(rawSelection as PluginSkinSelection | null));
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveSkinFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsGetStartup,
    async (): Promise<Result<PluginStartupSelection | null>> => {
      try {
        return ok(await loadStartupSelection());
      } catch (error) {
        return fail(
          'SETTINGS_READ_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsReadStartupFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsSetStartup,
    async (_event, rawSelection: unknown): Promise<Result<PluginStartupSelection | null>> => {
      if (rawSelection !== null && !pluginStartupSelectionSchema.safeParse(rawSelection).success) {
        return fail('SETTINGS_INVALID_INPUT', mt('ipc.settingsStartupInvalid'));
      }
      try {
        return ok(await applyStartupSelection(rawSelection as PluginStartupSelection | null));
      } catch (error) {
        return fail(
          'SETTINGS_WRITE_FAILED',
          error instanceof Error ? error.message : mt('ipc.settingsSaveStartupFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsExportBackup,
    async (event): Promise<Result<{ path: string } | null>> => {
      if (hasActiveRuns()) return fail('BACKUP_BUSY', mt('ipc.backupBusyExport'));
      const window = BrowserWindow.fromWebContents(event.sender);
      const defaultPath = `nexus-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      const selected = window
        ? await dialog.showSaveDialog(window, {
            title: mt('dialog.exportBackup'),
            defaultPath,
            filters: [{ name: mt('dialog.backupFilterName'), extensions: ['zip'] }]
          })
        : await dialog.showSaveDialog({
            title: mt('dialog.exportBackup'),
            defaultPath,
            filters: [{ name: mt('dialog.backupFilterName'), extensions: ['zip'] }]
          });
      if (selected.canceled || !selected.filePath) {
        return ok(null);
      }
      const destination = selected.filePath.toLowerCase().endsWith('.zip')
        ? selected.filePath
        : `${selected.filePath}.zip`;
      try {
        return ok(await createBackup(db, destination, paths));
      } catch (error) {
        return fail(
          'BACKUP_EXPORT_FAILED',
          error instanceof Error ? error.message : mt('ipc.backupExportFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsBackupStatus,
    async (): Promise<Result<{ pendingRestore: boolean }>> => {
      try {
        return ok(await getBackupStatus(paths));
      } catch (error) {
        return fail(
          'BACKUP_STATUS_FAILED',
          error instanceof Error ? error.message : mt('ipc.backupStatusFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.settingsImportBackup,
    async (event): Promise<Result<{ path: string; restartRequired: true } | null>> => {
      if (hasActiveRuns()) return fail('BACKUP_BUSY', mt('ipc.backupBusyImport'));
      const window = BrowserWindow.fromWebContents(event.sender);
      const selected = window
        ? await dialog.showOpenDialog(window, {
            title: mt('dialog.selectBackup'),
            properties: ['openFile'],
            filters: [{ name: mt('dialog.backupFilterName'), extensions: ['zip'] }]
          })
        : await dialog.showOpenDialog({
            title: mt('dialog.selectBackup'),
            properties: ['openFile'],
            filters: [{ name: mt('dialog.backupFilterName'), extensions: ['zip'] }]
          });
      if (selected.canceled || !selected.filePaths[0]) {
        return ok(null);
      }
      try {
        const result = await stageBackup(selected.filePaths[0], paths);
        return ok({ path: result.path, restartRequired: true });
      } catch (error) {
        return fail(
          'BACKUP_IMPORT_FAILED',
          error instanceof Error ? error.message : mt('ipc.backupImportFailed')
        );
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.cacheGetInfo, async (): Promise<Result<CacheInfo>> => {
    try {
      return ok(
        await getCacheInfo({
          files: paths.files,
          artifacts: paths.artifacts,
          logs: paths.logs,
          mcpWorkdir: getMcpWorkdirPath(paths.mcp)
        })
      );
    } catch (error) {
      return fail(
        'CACHE_INFO_FAILED',
        error instanceof Error ? error.message : mt('ipc.cacheInfoFailed')
      );
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.cacheClear,
    async (_event, rawTarget: unknown): Promise<Result<CacheInfo>> => {
      const parsed = cacheTargetSchema.safeParse(rawTarget);
      if (!parsed.success) {
        return fail('CACHE_INVALID_TARGET', mt('ipc.cacheInvalidTarget'), parsed.error.flatten());
      }
      if (hasActiveRuns()) {
        return fail('CACHE_BUSY', mt('ipc.cacheBusy'));
      }

      try {
        if (parsed.data === 'mcp' || parsed.data === 'all') {
          await getMcpService().dispose();
        }
        const info = await clearCache(
          {
            files: paths.files,
            artifacts: paths.artifacts,
            logs: paths.logs,
            mcpWorkdir: getMcpWorkdirPath(paths.mcp)
          },
          parsed.data
        );
        if ((parsed.data === 'files' || parsed.data === 'all') && !info.failed.includes('files')) {
          db.prepare('DELETE FROM files').run();
        }
        if (
          (parsed.data === 'artifacts' || parsed.data === 'all') &&
          !info.failed.includes('artifacts')
        ) {
          db.prepare('DELETE FROM artifacts').run();
        }
        if (parsed.data === 'mcp' || parsed.data === 'all') {
          getMcpService()
            .prewarm()
            .catch((error: unknown) => console.error('MCP 缓存清理后预热失败', error));
        }
        if (parsed.data === 'all') {
          try {
            await session.defaultSession.clearCache();
          } catch (error) {
            console.error('清理浏览器缓存失败', error);
          }
        }
        return ok(cacheInfoSchema.parse(info));
      } catch (error) {
        return fail(
          'CACHE_CLEAR_FAILED',
          error instanceof Error ? error.message : mt('ipc.cacheClearFailed')
        );
      }
    }
  );
};
