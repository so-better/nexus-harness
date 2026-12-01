/**
 * apply_patch：替换授权文件中的唯一文本。
 */

import { readFile, stat, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { FileToolContext, FileToolDefinition, FileToolResult } from '../../internal';
import { FileToolError, resolveWithinRoots, validateInput } from '../../internal';

const MAX_PATCH_FILE_BYTES = 10 * 1024 * 1024;
const inputSchema = z.object({
  path: z.string().min(1).max(4096),
  oldText: z.string().min(1).max(800_000),
  newText: z.string().max(800_000)
});

// 工具说明注入模型：替换授权文件内唯一匹配的文本，写前需审批
export const applyPatchToolDefinition: FileToolDefinition = {
  name: 'apply_patch',
  description:
    'Replace the unique matching text inside an authorized file; user approval is required before writing.',
  permission: 'write',
  requiresApproval: true,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      oldText: { type: 'string' },
      newText: { type: 'string' }
    },
    required: ['path', 'oldText', 'newText']
  }
};

export const runApplyPatchTool = async (
  { roots, primaryRoot }: FileToolContext,
  input: unknown
): Promise<FileToolResult> => {
  const parsed = validateInput(inputSchema, input);
  const target = await resolveWithinRoots(roots, primaryRoot, parsed.path);
  const info = await stat(target);
  if (info.size > MAX_PATCH_FILE_BYTES) {
    // 待修改文件超过大小上限；待替换文本必须恰好出现一次
    throw new FileToolError('FILE_TOO_LARGE', 'File to modify exceeds the size limit');
  }
  const content = await readFile(target, 'utf8');
  const occurrences = content.split(parsed.oldText).length - 1;
  if (occurrences !== 1) {
    throw new FileToolError(
      'PATCH_TARGET_INVALID',
      `Text to replace appears ${occurrences} times, but must appear exactly once`
    );
  }
  await writeFile(target, content.replace(parsed.oldText, parsed.newText), 'utf8');
  // 更新成功的输出：路径
  return { ok: true, output: `Updated ${parsed.path}` };
};
