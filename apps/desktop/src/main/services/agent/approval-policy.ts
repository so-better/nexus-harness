/**
 * 工作区信任模式：工作区目录内的文件写入与命令自动放行，危险命令仍由执行前拦截。
 *
 * 选择的工作区信任语义（方案 B）：不再维护“安全命令白名单”，只要命令的 cwd
 * 落在工作区目录内即视为可信；真正的破坏性命令由 `detectDangerousCommand`
 * 在命令执行前拦截，网络与 MCP 调用始终审批。
 */
import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { SessionRoot } from '@shared/ipc/contracts';

const FILE_WRITE_TOOLS = new Set(['write_file', 'apply_patch']);

const isInside = (root: string, target: string): boolean =>
  target === root || target.startsWith(`${root}${sep}`);

const resolveInsideRoot = async (
  root: string,
  raw: string | undefined
): Promise<string | undefined> => {
  const rootReal = await realpath(root).catch(() => undefined);
  if (!rootReal) return undefined;
  const target = raw ? (isAbsolute(raw) ? raw : resolve(rootReal, raw)) : rootReal;
  const canonical = await realpath(target).catch(async () => {
    const parent = await realpath(dirname(target)).catch(() => undefined);
    return parent ? join(parent, target.slice(dirname(target).length + 1)) : undefined;
  });
  return canonical && isInside(rootReal, canonical) ? canonical : undefined;
};

/**
 * 判断工作区信任模式是否可跳过审批。
 */
export const canAutoApproveWorkspace = async (
  name: string,
  input: unknown,
  roots: SessionRoot[]
): Promise<boolean> => {
  const directoryRoots = roots.filter((root) => root.kind === 'directory');
  if (!directoryRoots.length) return false;
  const record = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};

  // 路径解析时逐个尝试目录 root，命中任一 root 内即视为工作区内
  const resolveInsideWorkspace = async (raw: string | undefined): Promise<boolean> => {
    for (const root of directoryRoots) {
      if (await resolveInsideRoot(root.path, raw)) return true;
    }
    return false;
  };

  if (FILE_WRITE_TOOLS.has(name)) {
    const path = record['path'];
    if (typeof path !== 'string' || !path.trim()) return false;
    return resolveInsideWorkspace(path);
  }

  if (name === 'run_command') {
    const command = record['command'];
    const cwd = record['cwd'];
    if (typeof command !== 'string' || !command.trim()) return false;
    if (cwd !== undefined && typeof cwd !== 'string') return false;
    // cwd 省略时默认落在工作区根目录；危险命令由执行前拦截，这里只判断执行位置
    return resolveInsideWorkspace(typeof cwd === 'string' ? cwd : undefined);
  }

  return false;
};
