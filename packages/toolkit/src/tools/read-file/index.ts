/**
 * read_file：读取授权目录内文本文件，二进制按类型抽取。
 */

import { open, readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { z } from 'zod';
import { readTextFileOrExtract } from './binary-reader';
import type { FileToolContext, FileToolDefinition, FileToolResult } from '../../internal';
import { FileToolError, resolveWithinRoots, validateInput } from '../../internal';

const DEFAULT_MAX_BYTES = 200_000;
const MAX_BINARY_READ_BYTES = 50_000_000;
const MAX_IMAGE_READ_BYTES = 15_000_000;
const BINARY_EXTENSIONS =
  /\.(pdf|docx|xlsx|xls|pptx|zip|png|jpe?g|gif|webp|bmp|ico|mp3|mp4|wav|mov)$/i;
/** 图片扩展名到 MIME；命中时按视觉内容返回，而非尝试文本抽取。 */
const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon'
};
const inputSchema = z.object({
  path: z.string().min(1),
  offset: z.number().int().nonnegative().optional(),
  maxBytes: z.number().int().positive().max(1_000_000).optional(),
  asReference: z.boolean().optional()
});

// 工具说明与参数均注入模型：
// 读取授权目录内文本文件（图片按视觉内容返回），超限截断并可用 offset 继续；path 为目标路径，offset 为起始字节，maxBytes 为本次最大字节数，asReference 为 true 时图片只返回文件引用而非视觉内容
export const readFileToolDefinition: FileToolDefinition = {
  name: 'read_file',
  description:
    'Read a text file inside the authorized roots; image files are returned as visual content for you to inspect. Output is truncated when over the limit and can be continued with offset. Set asReference=true to get an image as a file reference (path, mime, bytes) instead of visual content.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: 'Path relative to the root or an absolute path inside the root'
      },
      offset: { type: 'number', description: 'Byte offset to start reading from, default 0' },
      maxBytes: { type: 'number', description: 'Maximum number of bytes to read' },
      asReference: {
        type: 'boolean',
        description:
          'For image files only: true returns a file reference (path, mime, bytes) instead of visual content; default false'
      }
    },
    required: ['path']
  }
};

export const runReadFileTool = async (
  { roots, primaryRoot }: FileToolContext,
  input: unknown
): Promise<FileToolResult> => {
  const parsed = validateInput(inputSchema, input);
  const target = await resolveWithinRoots(roots, primaryRoot, parsed.path);
  const info = await stat(target);
  // 目标是目录；二进制/抽取类文件不支持 offset 分页、超限与无可读文本的错误提示
  if (info.isDirectory())
    throw new FileToolError('IS_DIRECTORY', `Target is a directory: ${parsed.path}`);

  const imageMime = IMAGE_MIME_BY_EXTENSION[extname(target).toLowerCase()];
  if (imageMime) {
    if ((parsed.offset ?? 0) > 0) {
      throw new FileToolError('OFFSET_UNSUPPORTED', 'Images do not support offset pagination');
    }
    if (info.size > MAX_IMAGE_READ_BYTES) {
      throw new FileToolError('FILE_TOO_LARGE', `Image exceeds ${MAX_IMAGE_READ_BYTES} bytes`);
    }
    // asReference 为 true 时只返回文件引用，不注入视觉内容
    if (parsed.asReference) {
      return {
        ok: true,
        output: JSON.stringify({ path: target, mime: imageMime, bytes: info.size })
      };
    }
    const data = await readFile(target);
    return {
      ok: true,
      // 提示（英文）：图片已作为视觉内容附加，并给出绝对路径与大小，便于后续按路径处理
      output: `Image ${target} (${imageMime}, ${info.size} bytes) is attached as visual content for you to inspect.`,
      images: [{ mime: imageMime, data: data.toString('base64') }],
      imageRefs: [{ path: target, mime: imageMime }]
    };
  }

  const maxBytes = parsed.maxBytes ?? DEFAULT_MAX_BYTES;
  if (BINARY_EXTENSIONS.test(target)) {
    // 抽取类文件按整个文本截断，分页语义不成立；明确拒绝而非静默忽略 offset
    if ((parsed.offset ?? 0) > 0) {
      throw new FileToolError(
        'OFFSET_UNSUPPORTED',
        'Binary/extracted files do not support offset pagination'
      );
    }
    if (info.size > MAX_BINARY_READ_BYTES) {
      throw new FileToolError('FILE_TOO_LARGE', `File exceeds ${MAX_BINARY_READ_BYTES} bytes`);
    }
    const result = await readTextFileOrExtract(target, maxBytes);
    if (!result.output.trim()) {
      throw new FileToolError(
        'FILE_NO_TEXT',
        target.toLowerCase().endsWith('.pdf')
          ? `PDF has no extractable text layer: ${parsed.path}`
          : `File has no readable text: ${parsed.path}`
      );
    }
    return { ok: true, output: result.output };
  }

  // 文本文件从 offset 读取本次 maxBytes 范围，超出时提示剩余字节与续读方式
  const offset = parsed.offset ?? 0;
  if (info.size === 0) return { ok: true, output: '' };
  if (offset >= info.size) {
    // 偏移超出文件大小
    throw new FileToolError(
      'OFFSET_OUT_OF_RANGE',
      `Offset exceeds file size: ${offset}/${info.size}`
    );
  }
  const remaining = info.size - offset;
  const toRead = Math.min(remaining, maxBytes);
  const handle = await open(target, 'r');
  try {
    const buffer = Buffer.alloc(toRead);
    const { bytesRead } =
      toRead > 0 ? await handle.read(buffer, 0, toRead, offset) : { bytesRead: 0 };
    const chunk = buffer.subarray(0, bytesRead);
    if (chunk.includes(0)) {
      // 无法读取二进制文件
      throw new FileToolError('BINARY_FILE', `Cannot read binary file: ${parsed.path}`);
    }
    const text = chunk.toString('utf8');
    if (remaining > maxBytes) {
      // 截断提示：标注已读字节范围与续读 offset
      const end = offset + bytesRead;
      return {
        ok: true,
        output: `${text}\n\n...[truncated, read bytes ${offset}-${end} of ${info.size}; continue with offset=${end}]`
      };
    }
    return { ok: true, output: text };
  } finally {
    await handle.close();
  }
};
