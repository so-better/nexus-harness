/**
 * 更新检查偏好：默认启用启动时自动检查，保存到 userData/settings/update.json。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getAppDataPaths } from '../storage/paths';

const updateFileName = 'update.json';

/**
 * 读取已保存的自动检查开关；文件缺失或内容无效时返回 undefined。
 */
const readAutoCheck = async (directory: string): Promise<boolean | undefined> => {
  try {
    const raw = await readFile(join(directory, updateFileName), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('autoCheck' in parsed)) return undefined;
    const value = (parsed as { autoCheck?: unknown }).autoCheck;
    return typeof value === 'boolean' ? value : undefined;
  } catch {
    return undefined;
  }
};

/** 读取自动检查更新开关；缺失或无效时默认开启。 */
export const loadUpdateAutoCheck = async (settingsDir?: string): Promise<boolean> => {
  const directory = settingsDir ?? getAppDataPaths().settings;
  return (await readAutoCheck(directory)) ?? true;
};

/** 保存自动检查更新开关。 */
export const saveUpdateAutoCheck = async (
  enabled: boolean,
  settingsDir?: string
): Promise<void> => {
  const directory = settingsDir ?? getAppDataPaths().settings;
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, updateFileName),
    `${JSON.stringify({ autoCheck: enabled }, null, 2)}\n`,
    'utf8'
  );
};
