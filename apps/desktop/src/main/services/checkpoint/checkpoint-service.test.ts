/**
 * 检查点测试：快照与恢复。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CheckpointService } from './checkpoint-service';

describe('CheckpointService', () => {
  let directory = '';
  let workspace = '';
  let checkpoints: CheckpointService;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-checkpoint-'));
    workspace = await mkdtemp(join(tmpdir(), 'nexus-checkpoint-workspace-'));
    checkpoints = new CheckpointService(directory);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });

  it('restores existing files', async () => {
    const file = join(workspace, 'a.txt');
    await writeFile(file, 'before', 'utf8');

    const checkpoint = await checkpoints.create({
      sessionId: 'session-1',
      rootPath: workspace,
      filePath: file
    });
    await writeFile(file, 'after', 'utf8');

    await checkpoints.restore('session-1', checkpoint.checkpointId);
    await expect(readFile(file, 'utf8')).resolves.toBe('before');
  });

  it('returns the original and current text for review', async () => {
    const file = join(workspace, 'review.txt');
    await writeFile(file, 'before', 'utf8');
    const checkpoint = await checkpoints.create({
      sessionId: 'session-1',
      rootPath: workspace,
      filePath: file
    });
    await writeFile(file, 'after', 'utf8');

    await expect(checkpoints.diff('session-1', checkpoint.checkpointId)).resolves.toMatchObject({
      path: file,
      existed: true,
      oldText: 'before',
      newText: 'after',
      binary: false
    });
  });

  it('rejects unsafe checkpoint ids', async () => {
    await expect(checkpoints.diff('../session', '../checkpoint')).rejects.toThrow(
      'CHECKPOINT_INVALID_ID'
    );
  });

  it('removes files that did not exist before', async () => {
    const file = join(workspace, 'new.txt');
    const checkpoint = await checkpoints.create({
      sessionId: 'session-1',
      rootPath: workspace,
      filePath: file
    });
    await writeFile(file, 'created', 'utf8');

    await checkpoints.restore('session-1', checkpoint.checkpointId);
    await expect(readFile(file, 'utf8').catch(() => 'missing')).resolves.toBe('missing');
  });

  it('snapshots and restores the whole workspace', async () => {
    await mkdir(join(workspace, 'src'), { recursive: true });
    await writeFile(join(workspace, 'a.txt'), 'A0', 'utf8');
    await writeFile(join(workspace, 'src', 'b.txt'), 'B0', 'utf8');

    const snapshot = await checkpoints.createWorkspaceSnapshot({
      sessionId: 'session-1',
      rootPath: workspace
    });
    expect(snapshot.files).toBe(2);

    // 命令改写 a、删除 b
    await writeFile(join(workspace, 'a.txt'), 'A1', 'utf8');
    await rm(join(workspace, 'src', 'b.txt'));

    await checkpoints.restore('session-1', snapshot.checkpointId);
    await expect(readFile(join(workspace, 'a.txt'), 'utf8')).resolves.toBe('A0');
    await expect(readFile(join(workspace, 'src', 'b.txt'), 'utf8')).resolves.toBe('B0');
  });
});
