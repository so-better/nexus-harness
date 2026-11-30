/**
 * write_file：写入授权目录内文本文件。
 */

import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { FileToolContext, FileToolDefinition, FileToolResult } from '../../internal';
import { resolveForWrite, validateInput } from '../../internal';

const inputSchema = z.object({
  path: z.string().min(1).max(4096),
  content: z.string().max(800_000),
  createDirs: z.boolean().optional()
});

export const writeFileToolDefinition: FileToolDefinition = {
  name: 'write_file',
  description: '写入授权目录内的文本文件；父目录不存在时默认自动创建；写前需要用户审批。',
  permission: 'write',
  requiresApproval: true,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '目标文件路径，相对工作区根目录或绝对路径' },
      content: { type: 'string', description: '要写入的文本内容' },
      createDirs: {
        type: 'boolean',
        description: '目标父目录不存在时是否自动创建，默认 true；仅需在明确禁止建目录时设为 false'
      }
    },
    required: ['path', 'content']
  }
};

export const runWriteFileTool = async (
  { roots, primaryRoot }: FileToolContext,
  input: unknown
): Promise<FileToolResult> => {
  const parsed = validateInput(inputSchema, input);
  const target = await resolveForWrite(roots, primaryRoot, parsed.path, parsed.createDirs ?? true);
  await writeFile(target, parsed.content, 'utf8');
  return {
    ok: true,
    output: `已写入 ${parsed.path}（${Buffer.byteLength(parsed.content, 'utf8')} bytes）`
  };
};
