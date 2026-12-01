/**
 * read_artifact：读取上下文压缩时落盘的完整工具输出，支持字符偏移分页。
 * 产物按会话隔离，只读文本，不暴露真实文件路径。
 */

import type { AgentToolDefinition } from '@nexus/core';
import { z } from 'zod';
import type { ArtifactService } from '../artifacts/artifact-service';

/**
 * 单次默认读取字符数与上限；避免一次把超大产物全部塞回上下文。
 */
const DEFAULT_MAX_CHARS = 20_000;
const MAX_CHARS = 100_000;

/**
 * read_artifact 输入契约：artifactId 必填，offset 与 maxChars 用于分页。
 */
export const readArtifactInputSchema = z.object({
  artifactId: z.string().min(1),
  offset: z.number().int().nonnegative().optional(),
  maxChars: z.number().int().positive().max(MAX_CHARS).optional()
});

/**
 * read_artifact 工具定义；常驻 core，Plan 模式也可用（只读）。
 */
export const readArtifactToolDefinition: AgentToolDefinition = {
  name: 'read_artifact',
  // 工具说明（英文，注入模型 schema）：读取被截断或压缩的工具完整输出
  description:
    'Read the full tool output that was truncated or compacted; page through it with the artifactId and offset shown in the preview, and do not guess when content is unclear.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      // 参数说明（英文）：工具结果预览中给出的产物 ID
      artifactId: {
        type: 'string',
        description: 'The artifact ID shown in the tool result preview'
      },
      // 参数说明（英文）：字符偏移
      offset: { type: 'number', description: 'Character offset, default 0' },
      // 参数说明（英文）：本次最多读取字符数
      maxChars: {
        type: 'number',
        description: `Max characters to read this time, default ${DEFAULT_MAX_CHARS}`
      }
    },
    required: ['artifactId'],
    additionalProperties: false
  }
};

export interface ReadArtifactResult {
  ok: boolean;
  output: string;
  error?: { code: string; message: string };
}

/**
 * 读取选项：maxCharsLimit 由宿主按当前模型输入预算注入，避免一次取回过大分片再次撑爆上下文。
 */
export interface ReadArtifactOptions {
  maxCharsLimit?: number;
}

/**
 * 按会话读取产物分片；返回带 nextOffset 提示的结构化结果。
 */
export const runReadArtifactTool = async (
  artifacts: ArtifactService,
  sessionId: string,
  input: unknown,
  options: ReadArtifactOptions = {}
): Promise<ReadArtifactResult> => {
  const parsed = readArtifactInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      output: '',
      // 错误信息（英文）：artifactId 参数不合法
      error: { code: 'TOOL_INPUT_INVALID', message: 'Invalid artifactId parameter' }
    };
  }

  const offset = parsed.data.offset ?? 0;
  const maxChars = Math.min(
    parsed.data.maxChars ?? DEFAULT_MAX_CHARS,
    options.maxCharsLimit ?? MAX_CHARS
  );
  const slice = await artifacts.readRange(sessionId, parsed.data.artifactId, offset, maxChars);
  if (!slice) {
    return {
      ok: false,
      output: '',
      error: {
        code: 'ARTIFACT_NOT_FOUND',
        // 错误信息（英文）：未找到该产物，可能已被清理或不属于当前会话
        message:
          'Artifact not found; it may have been cleaned up or does not belong to this session'
      }
    };
  }

  // 已到内容末尾之后仍请求非零偏移，视为越界
  if (!slice.truncated && offset > 0 && slice.content === '') {
    return {
      ok: false,
      output: '',
      error: {
        code: 'ARTIFACT_OFFSET_OUT_OF_RANGE',
        // 错误信息（英文）：偏移超出内容长度
        message: `Offset exceeds content length: ${offset}`
      }
    };
  }

  const end = offset + slice.content.length;

  return {
    ok: true,
    output: JSON.stringify({
      kind: 'artifact_slice',
      artifactId: slice.artifactId,
      label: slice.label,
      bytes: slice.bytes,
      offset,
      end,
      truncated: slice.truncated,
      content: slice.content,
      ...(slice.truncated
        ? {
            // 提示（英文）：用 read_artifact 继续读取
            hint: `Use read_artifact({ artifactId: "${slice.artifactId}", offset: ${end} }) to continue reading`
          }
        : {})
    })
  };
};
