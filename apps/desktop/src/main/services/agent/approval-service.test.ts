/**
 * 审批服务测试：窗口隔离与 Run 取消。
 */

import { describe, expect, it } from 'vitest';
import { ApprovalService } from './approval-service';

describe('ApprovalService', () => {
  it('only lets the requesting window resolve', async () => {
    const service = new ApprovalService();
    const pending = service.request('approval-1', 'run-1', 1);

    expect(service.resolve('approval-1', true, 2)).toBe(false);
    expect(service.resolve('approval-1', true, 1)).toBe(true);
    await expect(pending).resolves.toBe(true);
  });

  it('rejects pending approvals when a run is cancelled', async () => {
    const service = new ApprovalService();
    const pending = service.request('approval-1', 'run-1', 1);

    service.cancelRun('run-1');
    await expect(pending).resolves.toBe(false);
  });

  it('auto-resolves eligible pending approvals only', async () => {
    const service = new ApprovalService();
    const command = service.request('approval-1', 'run-1', 1, {
      name: 'run_command',
      input: { command: 'ls' }
    });
    const other = service.request('approval-2', 'run-1', 1, {
      name: 'open_url',
      input: { url: 'https://example.com' }
    });
    const otherRun = service.request('approval-3', 'run-2', 1, {
      name: 'run_command',
      input: { command: 'pwd' }
    });

    await service.resolveEligibleForRun('run-1', (pending) => pending.toolName === 'run_command');

    await expect(command).resolves.toBe(true);
    // 不满足条件与其它 Run 的审批保持等待，可继续手动处理
    expect(service.resolve('approval-2', false, 1)).toBe(true);
    expect(service.resolve('approval-3', true, 1)).toBe(true);
    await expect(other).resolves.toBe(false);
    await expect(otherRun).resolves.toBe(true);
  });
});
