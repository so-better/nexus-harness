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

// 工具说明与参数注入模型：写入文本文件，默认自动创建父目录，写前需审批
export const writeFileToolDefinition: FileToolDefinition = {
  name: 'write_file',
  description:
    'Write a text file inside the authorized roots; parent directories are created automatically by default; user approval is required before writing.',
  permission: 'write',
  requiresApproval: true,
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'Target file path, relative to the workspace root or an absolute path'
      },
      content: { type: 'string', description: 'Text content to write' },
      createDirs: {
        type: 'boolean',
        description:
          'Whether to create missing parent directories automatically, default true; set to false only when creating directories must be disallowed'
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
  // 写入成功的输出：路径与字节数
  return {
    ok: true,
    output: `Wrote ${parsed.path} (${Buffer.byteLength(parsed.content, 'utf8')} bytes)`
  };
};
