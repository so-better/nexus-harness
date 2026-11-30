/**
 * Agent 运行失败错误码分类。
 * 可续跑失败：结束当前 Run 后由 UI 提供「继续」入口，不当作硬失败展示。
 */

/** 可通过「继续」续跑的失败错误码：步数上限、推理超限 */
export const RECOVERABLE_FAILURE_CODES = ['RUN_MAX_STEPS', 'AGENT_REASONING_LIMIT'] as const;

export type RecoverableFailureCode = (typeof RECOVERABLE_FAILURE_CODES)[number];

/**
 * 判断错误码是否属于可续跑失败。
 */
export const isRecoverableFailure = (code: string | undefined): boolean =>
  code !== undefined && (RECOVERABLE_FAILURE_CODES as readonly string[]).includes(code);
