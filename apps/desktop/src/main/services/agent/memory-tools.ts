/**
 * 记忆 Search 工具：让 Agent 按需检索已启用的全局记忆。
 */

import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import type { MemoryReadInput, MemorySearchInput } from '@shared/memory';
import { memoryReadInputSchema, memorySearchInputSchema } from '@shared/memory';
import type { MemoryService } from '../memory/memory-service';

export const memorySearchToolDefinition: AgentToolDefinition = {
  name: 'memory_search',
  // 工具说明（英文，注入模型 schema）：按关键词搜索用户长期记忆
  description:
    'Search the user\u2019s long-term memory by keyword; use when you need to recall user preferences, long-term facts, or confirmed decisions.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      // 参数说明（英文）：搜索关键词或自然语言查询
      query: { type: 'string', description: 'Search keywords or a natural-language query' },
      // 参数说明（英文）：最多返回条数
      limit: { type: 'number', description: 'Max results to return, default 10, max 20' }
    },
    required: ['query'],
    additionalProperties: false
  }
};

export const memoryReadToolDefinition: AgentToolDefinition = {
  name: 'memory_read',
  // 工具说明（英文，注入模型 schema）：读取一条完整记忆
  description:
    'Read one full memory item; use when a memory_search snippet is truncated or you need the complete text.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      // 参数说明（英文）：memory_search 返回的记忆 ID
      id: { type: 'string', description: 'The memory ID returned by memory_search' }
    },
    required: ['id'],
    additionalProperties: false
  }
};

const MAX_RESULT_CONTENT = 800;

const success = (value: unknown): ToolExecutionResult => ({
  ok: true,
  output: JSON.stringify(value)
});

/**
 * 读取单条记忆；检索开关关闭时返回结构化错误。
 */
export const executeMemoryReadTool = async (
  input: unknown,
  memory: MemoryService
): Promise<ToolExecutionResult> => {
  const parsed: MemoryReadInput = memoryReadInputSchema.parse(input);
  if (!memory.settings().retrieval) {
    // 错误信息（英文）：记忆检索已关闭
    return {
      ok: false,
      output: '',
      error: { code: 'MEMORY_RETRIEVAL_DISABLED', message: 'Memory retrieval is disabled' }
    };
  }
  const item = memory.find(parsed.id);
  return item && item.status === 'active'
    ? success({ memory: item })
    : // 错误信息（英文）：记忆不存在
      { ok: false, output: '', error: { code: 'MEMORY_NOT_FOUND', message: 'Memory not found' } };
};

/**
 * 执行记忆检索；检索开关关闭时返回结构化错误。
 */
export const executeMemorySearchTool = async (
  input: unknown,
  memory: MemoryService
): Promise<ToolExecutionResult> => {
  const parsed: MemorySearchInput = memorySearchInputSchema.parse(input);
  if (!memory.settings().retrieval) {
    // 错误信息（英文）：记忆检索已关闭
    return {
      ok: false,
      output: '',
      error: { code: 'MEMORY_RETRIEVAL_DISABLED', message: 'Memory retrieval is disabled' }
    };
  }
  const memories = memory.search(parsed.query, parsed.limit ?? 10);
  return success({
    memories: memories.map((item) => ({
      id: item.id,
      kind: item.kind,
      title: item.title,
      content: item.content.slice(0, MAX_RESULT_CONTENT),
      truncated: item.content.length > MAX_RESULT_CONTENT
    }))
  });
};
