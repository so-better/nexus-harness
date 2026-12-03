/**
 * 更新检查：手动/自动检查更新，发现新版本时弹窗提示（稍后处理 / 立即下载）。
 * 立即下载用系统浏览器打开安装包地址，稍后处理仅关闭弹窗。
 */

import { useMessage } from 'naive-ui';
import type { UpdateCheckResult } from '@shared/ipc/contracts';
import { t } from '@/app/i18n';
import { nexus } from '@/app/nexus-bridge';
import { unwrap } from '@/app/ipc';
import { checkForUpdate, getUpdateAutoCheck } from '@/app/update.api';
import { useConfirm } from '@/composables/use-confirm';

/** 用系统浏览器打开下载地址。 */
const openExternal = async (url: string): Promise<void> => {
  await unwrap(await nexus.app.openExternal(url));
};

// 进程内并发保护：自动检查与手动检查可能同时触发，避免重复请求与叠加弹窗
let checkInFlight = false;

/**
 * 提供更新检查能力；调用方需在组件 setup 中使用以复用宿主注入的 dialog/message。
 */
export const useUpdateCheck = () => {
  const message = useMessage();
  const { confirm } = useConfirm();

  /** 弹出更新提示：立即下载打开浏览器，稍后处理直接关闭。 */
  const promptUpdate = async (result: UpdateCheckResult): Promise<void> => {
    await confirm({
      title: t('update.availableTitle'),
      content: t('update.availableBody', { version: result.latestVersion }),
      positiveText: t('update.download'),
      negativeText: t('update.later'),
      type: 'info',
      onConfirm: async () => {
        if (!result.downloadUrl) return;
        await openExternal(result.downloadUrl);
      }
    });
  };

  /**
   * 执行一次检查；silent 为自动检查，跳过“已是最新/检查失败”的提示，仅在发现更新时弹窗。
   * 已有检查在途时直接忽略，避免并发。
   */
  const runCheck = async (silent: boolean): Promise<void> => {
    if (checkInFlight) return;
    checkInFlight = true;
    try {
      const result = await checkForUpdate();
      if (result.updateAvailable) {
        await promptUpdate(result);
        return;
      }
      if (!silent) message.success(t('update.upToDate'));
    } catch {
      if (!silent) message.error(t('update.checkFailed'));
    } finally {
      checkInFlight = false;
    }
  };

  /** 手动检查：会反馈“已是最新”或“检查失败”。 */
  const checkManually = (): Promise<void> => runCheck(false);

  /** 自动检查：仅在启用且发现更新时弹窗，失败静默。 */
  const maybeAutoCheck = async (): Promise<void> => {
    try {
      if (!(await getUpdateAutoCheck())) return;
    } catch {
      // 设置读取失败时不打扰用户
      return;
    }
    await runCheck(true);
  };

  return { checkManually, maybeAutoCheck };
};
