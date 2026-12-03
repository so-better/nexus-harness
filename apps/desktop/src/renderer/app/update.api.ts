/**
 * 更新检查 API：封装 window.nexus.update，组件不直接访问 nexus。
 */

import { nexus } from '@/app/nexus-bridge';
import { unwrap } from '@/app/ipc';
import type { UpdateCheckResult } from '@shared/ipc/contracts';

/** 检查更新；返回与服务器安装包目录比对的结果。 */
export const checkForUpdate = async (): Promise<UpdateCheckResult> =>
  unwrap(await nexus.update.check());

/** 读取是否启用启动时自动检查更新。 */
export const getUpdateAutoCheck = async (): Promise<boolean> =>
  unwrap(await nexus.update.getAutoCheck());

/** 保存是否启用启动时自动检查更新。 */
export const setUpdateAutoCheck = async (enabled: boolean): Promise<boolean> =>
  unwrap(await nexus.update.setAutoCheck(enabled));
