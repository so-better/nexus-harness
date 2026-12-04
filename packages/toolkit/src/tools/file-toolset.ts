/**
 * 文件工具集：把各独立文件工具绑定到授权 roots。
 */

import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { isSensitivePath } from '@nexus/runtime-utils';
import { readFileToolDefinition, runReadFileTool } from './read-file';
import { listDirToolDefinition, runListDirTool } from './list-dir';
import { writeFileToolDefinition, runWriteFileTool } from './write-file';
import { applyPatchToolDefinition, runApplyPatchTool } from './apply-patch';
import { runCommandToolDefinition, runRunCommandTool } from './run-command';
import { globToolDefinition, runGlobTool } from './glob';
import { grepToolDefinition, runGrepTool } from './grep';
import {
  FileToolError,
  resolveForWrite,
  resolveWithinRoots,
  type FileToolContext,
  type FileToolDefinition,
  type FileToolResult,
  type FileToolset
} from '../internal';

const tools = {
  read_file: { definition: readFileToolDefinition, run: runReadFileTool },
  list_dir: { definition: listDirToolDefinition, run: runListDirTool },
  write_file: { definition: writeFileToolDefinition, run: runWriteFileTool },
  apply_patch: { definition: applyPatchToolDefinition, run: runApplyPatchTool },
  run_command: { definition: runCommandToolDefinition, run: runRunCommandTool },
  glob: { definition: globToolDefinition, run: runGlobTool },
  grep: { definition: grepToolDefinition, run: runGrepTool }
} as const;

/**
 * 文件工具定义；无工作区时也注入 schema，首次调用再请求授权。
 */
export const fileToolDefinitions: FileToolDefinition[] = Object.values(tools).map(
  (item) => item.definition
);

/**
 * 创建绑定到 roots 的文件工具集；shell 为执行命令使用的可选 shell 路径。
 * `readOnlyRootPaths` 为只读附加 root（如应用数据目录），只对读取类工具生效；写入与命令仍限定在 `rootPaths`。
 */
export const createFileToolset = async (
  rootPaths: readonly string[],
  options: { shell?: string | null; readOnlyRootPaths?: readonly string[] } = {}
): Promise<FileToolset> => {
  const settleRoots = async (paths: readonly string[]): Promise<string[]> => {
    const settled = await Promise.allSettled(paths.map((root) => realpath(root)));
    return settled
      .filter((item): item is PromiseFulfilledResult<string> => item.status === 'fulfilled')
      .map((item) => item.value)
      .filter((root) => !isSensitivePath(root));
  };

  const roots = await settleRoots(rootPaths);
  const readOnlyRoots = await settleRoots(options.readOnlyRootPaths ?? []);
  // 相对路径优先基于可写 root；仅提供只读 root 时退化为只读 root
  const primaryRoot = roots[0] ?? readOnlyRoots[0];
  if (!primaryRoot) throw new Error('No usable authorized root');

  const baseContext = {
    primaryRoot,
    ...(options.shell ? { shell: options.shell } : {})
  };
  // 写入/命令只允许可写 roots；读取允许可写 roots 与只读 roots
  const writeContext: FileToolContext = { ...baseContext, roots };
  const readContext: FileToolContext = {
    ...baseContext,
    roots: [...roots, ...readOnlyRoots],
    // 无可写 root 时相对路径语义不确定，要求绝对路径
    ...(roots.length === 0 ? { requireAbsoluteRead: true } : {})
  };
  const definitions = Object.values(tools).map((item) => item.definition);

  const execute = async (name: string, input: unknown): Promise<FileToolResult> => {
    const tool = tools[name as keyof typeof tools];
    if (!tool) {
      // 未知工具
      return {
        ok: false,
        output: '',
        error: { code: 'TOOL_NOT_FOUND', message: `Unknown tool: ${name}` }
      };
    }
    // 读取类工具在可写 roots 与只读 roots 中解析；其余仅限可写 roots
    const context = tool.definition.permission === 'read' ? readContext : writeContext;
    // 无工作区：读取类工具要求绝对路径
    if (context.requireAbsoluteRead) {
      const pathValue =
        input && typeof input === 'object' ? (input as { path?: unknown }).path : undefined;
      if (typeof pathValue !== 'string' || !isAbsolute(pathValue)) {
        return {
          ok: false,
          output: '',
          error: {
            code: 'RELATIVE_PATH_REQUIRES_WORKSPACE',
            message:
              'Relative paths require a workspace; pass an absolute path under the app data directory.'
          }
        };
      }
    }
    try {
      return await tool.run(context, input);
    } catch (error) {
      if (error instanceof FileToolError) {
        return { ok: false, output: '', error: { code: error.code, message: error.message } };
      }
      if (error instanceof Error) {
        const code = (error as { code?: unknown }).code;
        if (typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)) {
          return {
            ok: false,
            output: '',
            error: {
              code: code === 'ENOENT' ? 'FILE_NOT_FOUND' : code,
              message: error.message
            }
          };
        }
      }
      return {
        ok: false,
        output: '',
        error: {
          code: 'TOOL_EXECUTION_FAILED',
          message: error instanceof Error ? error.message : String(error)
        }
      };
    }
  };

  const resolvePath: FileToolset['resolvePath'] = async (target, options = {}) => {
    if (options.mode === 'write') {
      return resolveForWrite(roots, primaryRoot, target, options.createDirs ?? false);
    }
    // 命令 cwd 等只允许落在可写 roots；普通读取可跨只读 roots
    const scopeRoots = options.scope === 'writable' ? roots : readContext.roots;
    return resolveWithinRoots(scopeRoots, primaryRoot, target);
  };

  return { definitions, roots: readContext.roots, execute, resolvePath };
};

export { runCommandInputSchema } from './run-command';
export type { FileToolDefinition, FileToolResult, FileToolset } from '../internal';
