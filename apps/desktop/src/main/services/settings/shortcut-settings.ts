/**
 * 快捷键覆盖设置：命令 id → 快捷键声明；未列出的命令使用默认值。
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { shortcutOverridesSchema, type ShortcutOverrides } from '@shared/ipc/contracts';
import { getAppDataPaths } from '../storage/paths';

const FILE_NAME = 'shortcuts.json';

/**
 * 读取快捷键覆盖；文件缺失或无效时回退为空（全部使用默认值）。
 */
export const loadShortcutOverrides = async (
  settingsDir?: string
): Promise<ShortcutOverrides> => {
  try {
    const raw = await readFile(join(settingsDir ?? getAppDataPaths().settings, FILE_NAME), 'utf8');
    const result = shortcutOverridesSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : {};
  } catch {
    return {};
  }
};

/**
 * 保存快捷键覆盖。
 */
export const saveShortcutOverrides = async (
  input: ShortcutOverrides,
  settingsDir?: string
): Promise<ShortcutOverrides> => {
  const parsed = shortcutOverridesSchema.parse(input);
  const directory = settingsDir ?? getAppDataPaths().settings;
  await mkdir(directory, { recursive: true });
  const target = join(directory, FILE_NAME);
  const temporary = join(directory, `${FILE_NAME}.${randomUUID()}.tmp`);
  try {
    // 先写临时文件再 rename，避免进程中断留下半截 JSON
    await writeFile(temporary, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  return parsed;
};
