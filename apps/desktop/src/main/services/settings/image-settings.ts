/**
 * 图像模型配置存储：保存独立模板列表，与对话 Provider 分离。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { imageSettingsSchema, type ImageSettings } from '@shared/image';
import { getAppDataPaths } from '../storage/paths';

const FILE_NAME = 'image.json';

/**
 * 读取图像配置；文件缺失或结构不合法时返回 null。
 */
export const loadImageSettings = async (settingsDir?: string): Promise<ImageSettings | null> => {
  try {
    const raw = await readFile(join(settingsDir ?? getAppDataPaths().settings, FILE_NAME), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const current = imageSettingsSchema.safeParse(parsed);
    return current.success ? current.data : null;
  } catch {
    return null;
  }
};

/**
 * 保存图像配置列表。
 */
export const saveImageSettings = async (
  value: ImageSettings,
  settingsDir?: string
): Promise<ImageSettings> => {
  const parsed = imageSettingsSchema.parse(value);
  const directory = settingsDir ?? getAppDataPaths().settings;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, FILE_NAME), `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
  return parsed;
};
