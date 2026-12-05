/**
 * Agent 运行失败错误码分类。
 * 可续跑失败：结束当前 Run 后由 UI 提供「继续」入口，不当作硬失败展示。
 */

/**
 * 可通过「继续」续跑的失败错误码：步数上限、无人值守到达总步数预算、输出超限、空回复，
 * 以及模型服务的瞬时网络中断（上游切断流、首字节/空闲超时）；这些场景工具尚未执行，
 * 直接续跑不会重放已完成的工具调用。
 */
export const RECOVERABLE_FAILURE_CODES = [
  'RUN_MAX_STEPS',
  'RUN_BUDGET_EXCEEDED',
  'AGENT_OUTPUT_LIMIT',
  'AGENT_EMPTY_RESPONSE',
  'PROVIDER_STREAM_FAILED',
  'PROVIDER_TIMEOUT'
] as const;

export type RecoverableFailureCode = (typeof RECOVERABLE_FAILURE_CODES)[number];

/**
 * 判断错误码是否属于可续跑失败。
 */
export const isRecoverableFailure = (code: string | undefined): boolean =>
  code !== undefined && (RECOVERABLE_FAILURE_CODES as readonly string[]).includes(code);
