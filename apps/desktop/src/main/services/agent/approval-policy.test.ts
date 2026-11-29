/**
 * 工作区信任：自动放行工作区目录内的文件写入与命令执行（危险命令另行拦截）。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionRoot } from '@shared/ipc/contracts';
import { canAutoApproveWorkspace } from './approval-policy';

describe('workspace approval policy', () => {
  let directory = '';
  let root: SessionRoot;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-approval-policy-'));
    const path = join(directory, 'workspace');
    await mkdir(path);
    await mkdir(join(path, 'src'));
    await writeFile(join(path, 'inside.txt'), 'ok');
    root = {
      id: 'root-1',
      sessionId: 'session-1',
      path,
      kind: 'directory',
      access: 'write',
      source: 'session',
      createdAt: 0
    };
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('auto-approves file writes inside the workspace', async () => {
    await expect(
      canAutoApproveWorkspace('write_file', { path: 'inside.txt' }, [root])
    ).resolves.toBe(true);
    await expect(
      canAutoApproveWorkspace('write_file', { path: '../outside.txt' }, [root])
    ).resolves.toBe(false);
  });

  it('auto-approves commands whose working directory is inside the workspace', async () => {
    // 省略 cwd 默认落在工作区根目录
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'find src -type f | head' }, [root])
    ).resolves.toBe(true);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'pnpm install' }, [root])
    ).resolves.toBe(true);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'npx tsc --noEmit', cwd: 'src' }, [root])
    ).resolves.toBe(true);
  });

  it('does not auto-approve commands targeting outside the workspace', async () => {
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'pnpm test', cwd: '../' }, [root])
    ).resolves.toBe(false);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'ls', cwd: join(tmpdir()) }, [root])
    ).resolves.toBe(false);
  });

  it('does not auto-approve a command without a valid command string', async () => {
    await expect(canAutoApproveWorkspace('run_command', { cwd: root.path }, [root])).resolves.toBe(
      false
    );
    await expect(
      canAutoApproveWorkspace('run_command', { command: '   ' }, [root])
    ).resolves.toBe(false);
  });

  it('does not auto-approve when there is no workspace root', async () => {
    await expect(canAutoApproveWorkspace('write_file', { path: 'x' }, [])).resolves.toBe(false);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'ls' }, [])
    ).resolves.toBe(false);
  });
});
