/**
 * list_dir：列出授权目录。
 */

import { readdir } from 'node:fs/promises';
import { z } from 'zod';
import type { FileToolContext, FileToolDefinition, FileToolResult } from '../../internal';
import { resolveWithinRoots, validateInput } from '../../internal';

const MAX_LIST_ENTRIES = 200;
const inputSchema = z.object({
  path: z.string().optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(MAX_LIST_ENTRIES).optional()
});

// 工具说明与参数注入模型：列出授权目录内容，条目过多用 offset 分页
export const listDirToolDefinition: FileToolDefinition = {
  name: 'list_dir',
  description:
    'List files and subdirectories inside the authorized roots; use offset to continue when there are too many entries.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Directory path, defaults to the primary root' },
      offset: { type: 'number', description: 'Number of entries to skip, default 0' },
      limit: { type: 'number', description: 'Maximum number of entries to return' }
    }
  }
};

export const runListDirTool = async (
  { roots, primaryRoot }: FileToolContext,
  input: unknown
): Promise<FileToolResult> => {
  const parsed = validateInput(inputSchema, input);
  const target = await resolveWithinRoots(roots, primaryRoot, parsed.path ?? '.');
  const entries = await readdir(target, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const offset = parsed.offset ?? 0;
  const limit = parsed.limit ?? MAX_LIST_ENTRIES;
  const end = offset + limit;
  const lines = entries
    .slice(offset, end)
    .map((entry) => `${entry.isDirectory() ? 'dir' : 'file'} ${entry.name}`);
  // 超出条目的截断提示与续读 offset
  if (entries.length > end) lines.push(`...[truncated, continue with offset=${end}]`);
  return { ok: true, output: lines.join('\n') };
};
