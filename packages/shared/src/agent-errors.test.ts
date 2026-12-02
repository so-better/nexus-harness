/**
 * 可续跑失败错误码判定测试。
 */
import { describe, expect, it } from 'vitest';
import { isRecoverableFailure, RECOVERABLE_FAILURE_CODES } from './agent-errors';

describe('isRecoverableFailure', () => {
  it('recognizes the known recoverable codes', () => {
    for (const code of RECOVERABLE_FAILURE_CODES) {
      expect(isRecoverableFailure(code)).toBe(true);
    }
  });

  it('treats transient provider stream/timeout failures as recoverable', () => {
    expect(isRecoverableFailure('PROVIDER_STREAM_FAILED')).toBe(true);
    expect(isRecoverableFailure('PROVIDER_TIMEOUT')).toBe(true);
  });

  it('rejects undefined and other codes', () => {
    expect(isRecoverableFailure(undefined)).toBe(false);
    expect(isRecoverableFailure('PROVIDER_HTTP_401')).toBe(false);
    expect(isRecoverableFailure('AGENT_NO_PROGRESS')).toBe(false);
  });
});
