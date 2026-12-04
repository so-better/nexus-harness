/**
 * 输入区历史记录持久化：保存到 userData/settings/input-history.json，跨会话共享。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inputHistorySchema, type InputHistory } from '@shared/ipc/contracts';
import { getAppDataPaths } from '../storage/paths';

const fileName = 'input-history.json';

/**
 * 读取已保存的输入历史；文件缺失或内容无效时返回空数组。
 */
export const loadInputHistory = async (settingsDir?: string): Promise<InputHistory> => {
  const directory = settingsDir ?? getAppDataPaths().settings;
  try {
    const raw = await readFile(join(directory, fileName), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const items =
      parsed && typeof parsed === 'object' && 'items' in parsed
        ? (parsed as { items?: unknown }).items
        : undefined;
    const result = inputHistorySchema.safeParse(items);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
};

/**
 * 保存输入历史；写入失败时抛错，由调用方转换为结构化错误。
 */
export const saveInputHistory = async (
  items: InputHistory,
  settingsDir?: string
): Promise<void> => {
  const directory = settingsDir ?? getAppDataPaths().settings;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, fileName), `${JSON.stringify({ items }, null, 2)}\n`, 'utf8');
};
