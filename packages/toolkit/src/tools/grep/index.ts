/**
 * grep：在授权目录内搜索文本。
 */

import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { FileToolContext, FileToolDefinition, FileToolResult } from '../../internal';
import { validateInput } from '../../internal';
import {
  MAX_GREP_FILE_BYTES,
  MAX_GREP_OUTPUT_BYTES,
  MAX_SEARCH_RESULTS,
  globToRegExp,
  resolveSearchRoot,
  walkFiles
} from '../../internal';

/**
 * 默认返回的匹配数：grep 主要用于定位，先给少量结果，更多用 offset 分页读取。
 */
const DEFAULT_GREP_LIMIT = 50;

const inputSchema = z.object({
  pattern: z.string().min(1).max(2_000),
  path: z.string().optional(),
  glob: z.string().min(1).max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(MAX_SEARCH_RESULTS).optional()
});

// 工具说明与参数注入模型：搜索文本内容，返回路径/行号/匹配行，结果过多用 offset 分页
export const grepToolDefinition: FileToolDefinition = {
  name: 'grep',
  description:
    'Search text content inside the authorized roots, returning path, line number, and matching line; use offset to continue when there are too many results.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regular expression' },
      path: {
        type: 'string',
        description: 'Search starting point: a file or directory; defaults to the root'
      },
      glob: { type: 'string', description: 'Optional file filter pattern' },
      offset: { type: 'number', description: 'Number of matches to skip, default 0' },
      limit: { type: 'number', description: 'Maximum number of matches to return' }
    },
    required: ['pattern']
  }
};

export const runGrepTool = async (
  { roots, primaryRoot }: FileToolContext,
  input: unknown
): Promise<FileToolResult> => {
  const parsed = validateInput(inputSchema, input);
  const target = isAbsolute(parsed.path ?? '.')
    ? (parsed.path ?? '.')
    : resolve(primaryRoot, parsed.path ?? '.');
  const base = await resolveSearchRoot(roots, target);
  let matcher: RegExp;
  try {
    matcher = new RegExp(parsed.pattern, 'i');
  } catch {
    // 正则表达式不合法
    return {
      ok: false,
      output: '',
      error: { code: 'INVALID_PATTERN', message: 'Invalid regular expression' }
    };
  }
  const fileMatcher = parsed.glob ? globToRegExp(parsed.glob) : undefined;
  const offset = parsed.offset ?? 0;
  const limit = parsed.limit ?? DEFAULT_GREP_LIMIT;
  const lines: string[] = [];
  let bytes = 0;
  let matched = 0;
  let capped = false;

  // 单个文件按文件内容匹配；路径展示为相对工作区根目录，便于模型定位
  const scanFile = async (path: string, displayPath: string): Promise<boolean> => {
    const info = await stat(path);
    if (info.size > MAX_GREP_FILE_BYTES) return false;
    const buffer = await readFile(path);
    if (buffer.includes(0)) return false;
    for (const [index, line] of buffer.toString('utf8').split(/\r?\n/).entries()) {
      if (!matcher.test(line)) continue;
      matched += 1;
      if (matched <= offset) continue;
      if (lines.length >= limit || bytes >= MAX_GREP_OUTPUT_BYTES) {
        capped = true;
        return true;
      }
      const item = `${displayPath}:${index + 1}: ${line.slice(0, 500)}`;
      lines.push(item);
      bytes += Buffer.byteLength(item, 'utf8') + 1;
    }
    return false;
  };

  const baseInfo = await stat(base);
  if (baseInfo.isFile()) {
    const primary = await realpath(primaryRoot).catch(() => primaryRoot);
    const rel = relative(primary, base).split(sep).join('/');
    const displayPath = rel && !rel.startsWith('..') ? rel : base;
    await scanFile(base, displayPath);
  } else {
    await walkFiles(base, base, (path, relativePath) => {
      if (fileMatcher && !fileMatcher.test(relativePath)) return false;
      return scanFile(path, relativePath);
    });
  }
  if (matched === 0) {
    // 没有匹配内容；还有更多匹配的续读 offset
    return { ok: true, output: '', error: { code: 'NO_MATCHES', message: 'No matches found' } };
  }
  const more = capped || matched > offset + lines.length;
  const output = lines.join('\n');
  return {
    ok: true,
    output: more
      ? `${output}${output ? '\n' : ''}...[more matches available, continue with offset=${offset + lines.length}]`
      : output
  };
};
