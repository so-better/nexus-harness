/**
 * 文件工具共享类型、输入校验与授权路径解析。
 */

import { mkdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { z } from 'zod';
import { isSensitivePath } from '@nexus/runtime-utils';

export interface FileToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  permission: 'read' | 'write' | 'execute' | 'network';
  requiresApproval: boolean;
}

export interface FileToolResult {
  ok: boolean;
  output: string;
  /** 图片文件读取结果（base64）；由宿主转为视觉内容回注模型 */
  images?: { mime: string; data: string }[];
  /** 图片的本地引用（绝对路径），供宿主写入事件用于历史重建 */
  imageRefs?: { path: string; mime: string }[];
  error?: { code: string; message: string };
}

export interface FileToolset {
  definitions: FileToolDefinition[];
  /** 读取解析使用的全部 roots（可写 + 只读），供宿主判断目标是否越界 */
  roots: readonly string[];
  execute: (name: string, input: unknown) => Promise<FileToolResult>;
  resolvePath: (
    target: string,
    options?: {
      mode?: 'read' | 'write';
      createDirs?: boolean;
      /** read 模式下解析范围：all 含只读 root，writable 仅可写 root（用于命令 cwd 等） */
      scope?: 'all' | 'writable';
    }
  ) => Promise<string>;
}

export interface FileToolContext {
  roots: readonly string[];
  primaryRoot: string;
  /** 执行命令使用的 shell 可执行路径；缺省按平台自动选择 */
  shell?: string | null;
  /** 无工作区（仅只读 root）时，读取类工具要求绝对路径，避免相对路径落到不确定的只读 root */
  requireAbsoluteRead?: boolean;
}

export class FileToolError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'FileToolError';
  }
}

export const validateInput = <T>(schema: z.ZodType<T>, input: unknown): T => {
  const result = schema.safeParse(input);
  if (!result.success) {
    // 工具参数不合法
    const message = result.error.issues.map((issue) => issue.message).join('; ');
    throw new FileToolError('INVALID_INPUT', message || 'Invalid tool arguments');
  }
  return result.data;
};

const isInsideRoots = (roots: readonly string[], target: string): boolean =>
  roots.some((root) => target === root || target.startsWith(`${root}${sep}`));

/**
 * 相对路径基于 primary root，绝对路径必须落在任一 root 内。
 */
export const resolveWithinRoots = async (
  roots: readonly string[],
  primaryRoot: string,
  target: string
): Promise<string> => {
  const absolute = isAbsolute(target) ? target : resolve(primaryRoot, target);
  const resolved = await realpath(absolute).catch(async () => {
    const parent = await realpath(dirname(absolute));
    return join(parent, basename(absolute));
  });
  // 路径越界与敏感路径提示
  if (!isInsideRoots(roots, resolved)) {
    throw new FileToolError('PATH_OUTSIDE_ROOT', `Path is outside the authorized roots: ${target}`);
  }
  if (isSensitivePath(resolved)) {
    throw new FileToolError('PATH_SENSITIVE', `Sensitive path is not accessible: ${target}`);
  }
  return resolved;
};

/**
 * 写入路径允许末级文件不存在；先校验最近存在的祖先。
 */
export const resolveForWrite = async (
  roots: readonly string[],
  primaryRoot: string,
  target: string,
  createDirs: boolean
): Promise<string> => {
  const absolute = isAbsolute(target) ? target : resolve(primaryRoot, target);
  const parentDir = dirname(absolute);
  let current = parentDir;
  while (true) {
    try {
      const real = await realpath(current);
      if (!isInsideRoots(roots, real)) {
        throw new FileToolError(
          'PATH_OUTSIDE_ROOT',
          `Path is outside the authorized roots: ${target}`
        );
      }
      if (createDirs) {
        await mkdir(parentDir, { recursive: true });
      } else if (current !== parentDir) {
        // 父目录层级不存在且不允许创建：给出可操作提示，避免上游只看到裸 ENOENT
        throw new FileToolError(
          'FILE_NOT_FOUND',
          `Target directory does not exist: ${parentDir}; set createDirs to true to create parent directories automatically.`
        );
      }
      return resolveWithinRoots(roots, primaryRoot, absolute);
    } catch (error) {
      if (error instanceof FileToolError) throw error;
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
};
