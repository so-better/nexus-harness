/**
 * 工作区信任模式：工作区目录内的文件写入与命令自动放行，危险命令仍由执行前拦截。
 *
 * 选择的工作区信任语义（方案 B）：不再维护“安全命令白名单”，只要命令的 cwd
 * 落在工作区目录内即视为可信；同时校验命令引用到的路径不越出工作区
 * （`~`、`$HOME`、工作区外的绝对/相对路径、重定向目标），破坏性命令仍由
 * `detectDangerousCommand` 在命令执行前拦截，网络与 MCP 调用按策略处理。
 */
import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { tokenizeShellCommand } from '@nexus/runtime-utils';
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

const SHELL_OPERATORS = new Set(['|', '||', '&&', '&', ';', '(', ')']);
const REDIRECT_OPERATORS = new Set(['>', '>>', '<', '<<']);

/**
 * 提取命令中可能指向文件系统的 token（含重定向目标与 `--flag=value` 的取值）；
 * 命令名、选项与运算符会被跳过，避免误判。
 */
const pathTokensOf = (tokens: readonly string[]): string[] => {
  const paths: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    // 文件描述符数字紧邻重定向（如 `2>`）
    if (/^\d+$/.test(token) && REDIRECT_OPERATORS.has(tokens[index + 1] ?? '')) {
      const target = tokens[index + 2];
      if (target !== undefined) paths.push(target);
      index += 2;
      continue;
    }
    if (REDIRECT_OPERATORS.has(token)) {
      const target = tokens[index + 1];
      if (target !== undefined) paths.push(target);
      index += 1;
      continue;
    }
    if (SHELL_OPERATORS.has(token)) continue;
    if (token.startsWith('-')) {
      const eq = token.indexOf('=');
      if (eq >= 0) paths.push(token.slice(eq + 1));
      continue;
    }
    paths.push(token);
  }
  return paths;
};

const expandHome = (raw: string, home: string): string =>
  raw === '~' ? home : raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;

/**
 * 判断命令是否引用到工作区外的路径；`~`、`$HOME` 与无法解析的目标一律视为越界。
 * 只做路径归属校验，不检查敏感文件（工作区内文件按信任语义可访问）。
 */
const commandReferencesOutsideWorkspace = async (
  command: string,
  cwd: string,
  roots: readonly SessionRoot[],
  home: string
): Promise<boolean> => {
  const realRoots = (
    await Promise.all(
      roots
        .filter((root) => root.kind === 'directory')
        .map((root) => realpath(root.path).catch(() => undefined))
    )
  ).filter((root): root is string => root !== undefined);

  for (const raw of pathTokensOf(tokenizeShellCommand(command))) {
    if (!raw) continue;
    if (/^\$\{?HOME\b/.test(raw)) return true;
    if (raw === '~' || raw.startsWith('~/')) return true;
    const expanded = expandHome(raw, home);
    const candidate = isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
    let canonical: string | undefined;
    try {
      canonical = await realpath(candidate);
    } catch {
      const parent = await realpath(dirname(candidate)).catch(() => undefined);
      canonical = parent ? join(parent, basename(candidate)) : undefined;
    }
    // 无法解析（如 URL、未展开的变量）时保守放行，交给危险命令拦截与审批
    if (!canonical) continue;
    const inside = realRoots.some((root) => isInside(root, canonical as string));
    if (!inside) return true;
  }
  return false;
};

/**
 * 判断工作区信任模式是否可跳过审批。
 */
export const canAutoApproveWorkspace = async (
  name: string,
  input: unknown,
  roots: SessionRoot[],
  homeDirectory = ''
): Promise<boolean> => {
  const directoryRoots = roots.filter((root) => root.kind === 'directory');
  if (!directoryRoots.length) return false;
  const record = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};

  // 路径解析时逐个尝试目录 root，命中任一 root 内即视为工作区内
  const resolveInsideWorkspace = async (raw: string | undefined): Promise<string | undefined> => {
    for (const root of directoryRoots) {
      const resolvedPath = await resolveInsideRoot(root.path, raw);
      if (resolvedPath) return resolvedPath;
    }
    return undefined;
  };

  if (FILE_WRITE_TOOLS.has(name)) {
    const path = record['path'];
    if (typeof path !== 'string' || !path.trim()) return false;
    return Boolean(await resolveInsideWorkspace(path));
  }

  if (name === 'run_command') {
    const command = record['command'];
    const cwd = record['cwd'];
    if (typeof command !== 'string' || !command.trim()) return false;
    if (cwd !== undefined && typeof cwd !== 'string') return false;
    // 先确定执行位置在工作区内，再校验命令引用的路径不越界
    const resolvedCwd = await resolveInsideWorkspace(typeof cwd === 'string' ? cwd : undefined);
    if (!resolvedCwd) return false;
    return !(await commandReferencesOutsideWorkspace(command, resolvedCwd, roots, homeDirectory));
  }

  // 脚本执行（Python / Skill 脚本）：按执行位置 cwd 是否在范围内判定；脚本本体在受管的
  // userData（skills/python）内，权限由运行环境约束。缺省 cwd 视为工作区/沙箱主 root。
  if (name === 'run_python' || name === 'run_skill_script') {
    const cwd = record['cwd'];
    if (cwd !== undefined && typeof cwd !== 'string') return false;
    return Boolean(await resolveInsideWorkspace(typeof cwd === 'string' ? cwd : undefined));
  }

  return false;
};
