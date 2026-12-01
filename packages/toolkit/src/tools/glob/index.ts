/**
 * glob：按模式查找授权目录内文件。
 */

import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { FileToolContext, FileToolDefinition, FileToolResult } from '../../internal';
import { validateInput } from '../../internal';
import { MAX_SEARCH_RESULTS, globToRegExp, resolveSearchRoot, walkFiles } from '../../internal';

const inputSchema = z.object({
  pattern: z.string().min(1).max(500),
  path: z.string().optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(MAX_SEARCH_RESULTS).optional()
});

// 工具说明与参数注入模型：按 glob 模式查找文件返回相对路径，结果过多用 offset 分页
export const globToolDefinition: FileToolDefinition = {
  name: 'glob',
  description:
    'Find files matching a glob pattern inside the authorized roots and return relative paths; use offset to continue when there are too many results.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'For example **/*.ts' },
      path: { type: 'string', description: 'Search starting point, defaults to the root' },
      offset: { type: 'number', description: 'Number of results to skip, default 0' },
      limit: { type: 'number', description: 'Maximum number of results to return' }
    },
    required: ['pattern']
  }
};

export const runGlobTool = async (
  { roots, primaryRoot }: FileToolContext,
  input: unknown
): Promise<FileToolResult> => {
  const parsed = validateInput(inputSchema, input);
  const target = isAbsolute(parsed.path ?? '.')
    ? (parsed.path ?? '.')
    : resolve(primaryRoot, parsed.path ?? '.');
  const base = await resolveSearchRoot(roots, target);
  const matcher = globToRegExp(parsed.pattern);
  const offset = parsed.offset ?? 0;
  const limit = parsed.limit ?? MAX_SEARCH_RESULTS;
  const matches: string[] = [];
  let matched = 0;
  let capped = false;

  const baseInfo = await stat(base);
  if (baseInfo.isFile()) {
    // 起点为单个文件：按相对工作区根目录的路径参与匹配
    const primary = await realpath(primaryRoot).catch(() => primaryRoot);
    const rel = relative(primary, base).split(sep).join('/');
    const displayPath = rel && !rel.startsWith('..') ? rel : base;
    if (matcher.test(displayPath)) {
      matched = 1;
      if (offset === 0 && matches.length < limit) matches.push(displayPath);
    }
  } else {
    await walkFiles(base, base, (_path, relativePath) => {
      if (!matcher.test(relativePath)) return false;
      matched += 1;
      if (matched <= offset) return false;
      if (matches.length >= limit) {
        capped = true;
        return true;
      }
      matches.push(relativePath);
      return false;
    });
  }
  if (matched === 0) {
    // 没有匹配的文件；还有更多文件的续读 offset
    return { ok: true, output: '', error: { code: 'NO_MATCHES', message: 'No matching files' } };
  }
  const more = capped || matched > offset + matches.length;
  const output = matches.join('\n');
  return {
    ok: true,
    output: more
      ? `${output}${output ? '\n' : ''}...[more files available, continue with offset=${offset + matches.length}]`
      : output
  };
};
