/**
 * 工作区信任：自动放行工作区目录内的文件写入与命令（命令引用路径不得越出工作区）。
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
    await writeFile(join(path, '.env'), 'SECRET=1');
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
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'find src -type f | head' }, [root])
    ).resolves.toBe(true);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'pnpm install' }, [root])
    ).resolves.toBe(true);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'npx tsc --noEmit', cwd: 'src' }, [root])
    ).resolves.toBe(true);
    // 工作区内的隐藏/敏感文件按信任语义可访问
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'cat .env' }, [root])
    ).resolves.toBe(true);
  });

  it('refuses commands that reference paths outside the workspace', async () => {
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'cat ~/.ssh/id_rsa' }, [root], '/Users/x')
    ).resolves.toBe(false);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'cat $HOME/.aws/credentials' }, [root])
    ).resolves.toBe(false);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'cat /etc/passwd' }, [root])
    ).resolves.toBe(false);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'echo x > /tmp/out' }, [root])
    ).resolves.toBe(false);
    await expect(
      canAutoApproveWorkspace('run_command', { command: 'cp secret.txt ../outside' }, [root])
    ).resolves.toBe(false);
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
    await expect(canAutoApproveWorkspace('run_command', { command: '   ' }, [root])).resolves.toBe(
      false
    );
  });

  it('auto-approves python and skill script execution inside the workspace', async () => {
    await expect(canAutoApproveWorkspace('run_python', {}, [root])).resolves.toBe(true);
    await expect(canAutoApproveWorkspace('run_python', { cwd: 'src' }, [root])).resolves.toBe(true);
    await expect(canAutoApproveWorkspace('run_python', { cwd: '../' }, [root])).resolves.toBe(
      false
    );
    await expect(
      canAutoApproveWorkspace('run_skill_script', { skill: 'x', path: 'run.sh' }, [root])
    ).resolves.toBe(true);
    // 无任何 root 时不放行
    await expect(canAutoApproveWorkspace('run_python', {}, [])).resolves.toBe(false);
  });

  it('does not auto-approve when there is no workspace root', async () => {
    await expect(canAutoApproveWorkspace('write_file', { path: 'x' }, [])).resolves.toBe(false);
    await expect(canAutoApproveWorkspace('run_command', { command: 'ls' }, [])).resolves.toBe(
      false
    );
  });
});
