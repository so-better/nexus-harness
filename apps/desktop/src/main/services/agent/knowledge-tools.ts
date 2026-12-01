/**
 * 知识库检索工具：按需读取用户导入的资料并返回可引用片段。
 */

import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import { knowledgeSearchInputSchema, type KnowledgeSearchInput } from '@shared/knowledge';
import type { KnowledgeService } from '../knowledge/knowledge-service';

export const searchKnowledgeToolDefinition: AgentToolDefinition = {
  name: 'search_knowledge',
  // 工具说明（英文，注入模型 schema）：搜索用户知识库中的私有资料
  description:
    'Search private material in the user\u2019s knowledge base; use when referencing product docs, specs, notes, or internal material. Returns matched snippets, source names, and titles.',
  permission: 'read',
  requiresApproval: false,
  inputSchema: {
    type: 'object',
    properties: {
      // 参数说明（英文）：自然语言问题或关键词
      query: { type: 'string', description: 'A natural-language question or keywords' },
      // 参数说明（英文）：最多返回条数
      limit: { type: 'number', description: 'Max results to return, default 8, max 20' }
    },
    required: ['query'],
    additionalProperties: false
  }
};

/**
 * 执行知识库检索；无命中时返回空数组而不是错误。
 */
export const executeSearchKnowledgeTool = async (
  input: unknown,
  knowledge: KnowledgeService
): Promise<ToolExecutionResult> => {
  const parsed: KnowledgeSearchInput = knowledgeSearchInputSchema.parse(input);
  const hits = knowledge.search(parsed);
  return { ok: true, output: JSON.stringify({ query: parsed.query, hits }) };
};
