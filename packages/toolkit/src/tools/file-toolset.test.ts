/**
 * 文件工具测试：读取、列目录与路径越界保护。
 */

import { access, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFileToolset } from './file-toolset';

describe('file tools', () => {
  let root = '';
  let toolset: Awaited<ReturnType<typeof createFileToolset>>;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nexus-tools-'));
    await writeFile(join(root, 'a.txt'), 'hello', 'utf8');
    toolset = await createFileToolset([root]);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('reads a text file inside the root', async () => {
    const result = await toolset.execute('read_file', { path: 'a.txt' });

    expect(result).toEqual({ ok: true, output: 'hello' });
  });

  it('only reads the requested prefix for large files', async () => {
    await writeFile(join(root, 'large.txt'), 'x'.repeat(1000), 'utf8');

    const result = await toolset.execute('read_file', { path: 'large.txt', maxBytes: 10 });

    expect(result.ok).toBe(true);
    expect(result.output.startsWith('xxxxxxxxxx')).toBe(true);
    expect(result.output).toContain('truncated');
  });

  it('lists directory entries', async () => {
    const result = await toolset.execute('list_dir', {});

    expect(result.ok).toBe(true);
    expect(result.output).toContain('file a.txt');
  });

  it('skips missing roots when at least one root is valid', async () => {
    const recovered = await createFileToolset([join(root, 'missing'), root]);
    const result = await recovered.execute('read_file', { path: 'a.txt' });
    expect(result).toEqual({ ok: true, output: 'hello' });
  });

  it('blocks sensitive paths even inside a valid root', async () => {
    const ssh = join(root, '.ssh');
    await mkdir(ssh);
    await writeFile(join(ssh, 'id_rsa'), 'secret', 'utf8');

    const result = await toolset.execute('read_file', { path: '.ssh/id_rsa' });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('PATH_SENSITIVE');
  });

  it('rejects paths outside the root', async () => {
    const result = await toolset.execute('read_file', { path: '../outside.txt' });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('PATH_OUTSIDE_ROOT');
  });

  it('reports missing files', async () => {
    const result = await toolset.execute('read_file', { path: 'missing.txt' });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('FILE_NOT_FOUND');
  });

  it('writes and patches files inside the root', async () => {
    const written = await toolset.execute('write_file', {
      path: 'b.txt',
      content: 'hello'
    });
    expect(written.ok).toBe(true);

    const patched = await toolset.execute('apply_patch', {
      path: 'b.txt',
      oldText: 'hello',
      newText: 'world'
    });
    expect(patched.ok).toBe(true);

    const read = await toolset.execute('read_file', { path: 'b.txt' });
    expect(read.output).toBe('world');
  });

  it('blocks dangerous commands', async () => {
    const result = await toolset.execute('run_command', { command: 'rm -rf /' });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('COMMAND_BLOCKED');
  });

  it('runs safe commands with blocked cwd outside root', async () => {
    const result = await toolset.execute('run_command', { command: 'echo hello' });

    expect(result.ok).toBe(true);
    expect(result.output.trim()).toBe('hello');
  });

  it('does not follow symlinks outside the root when creating directories', async () => {
    if (process.platform === 'win32') return;

    const outside = await mkdtemp(join(tmpdir(), 'nexus-tools-outside-'));
    await symlink(outside, join(root, 'link'));
    try {
      const result = await toolset.execute('write_file', {
        path: 'link/new/file.txt',
        content: 'x',
        createDirs: true
      });

      expect(result.ok).toBe(false);
      await expect(access(join(outside, 'new', 'file.txt'))).rejects.toThrow();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('rejects binary files', async () => {
    await writeFile(join(root, 'binary.bin'), Buffer.from([0, 1, 2]));

    const result = await toolset.execute('read_file', { path: 'binary.bin' });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('BINARY_FILE');
  });

  it('reads from a read-only root without any writable root', async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'nexus-tools-data-'));
    await writeFile(join(dataRoot, 'upload.mp4'), 'video-bytes', 'utf8');
    try {
      const readOnly = await createFileToolset([], { readOnlyRootPaths: [dataRoot] });

      const read = await readOnly.execute('read_file', { path: join(dataRoot, 'upload.mp4') });
      expect(read).toEqual({ ok: true, output: 'video-bytes' });

      const write = await readOnly.execute('write_file', {
        path: join(dataRoot, 'new.txt'),
        content: 'x'
      });
      expect(write.ok).toBe(false);
      expect(write.error?.code).toBe('PATH_OUTSIDE_ROOT');

      // 命令 cwd 只允许可写 root：仅只读 root 时解析失败
      await expect(readOnly.resolvePath('.', { scope: 'writable' })).rejects.toThrow();

      // 无工作区时相对路径被拒绝，要求绝对路径
      const relative = await readOnly.execute('read_file', { path: 'upload.mp4' });
      expect(relative.ok).toBe(false);
      expect(relative.error?.code).toBe('RELATIVE_PATH_REQUIRES_WORKSPACE');
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });

  it('reads from both workspace and read-only roots but writes only to the workspace', async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'nexus-tools-data-'));
    await writeFile(join(dataRoot, 'output.txt'), 'data', 'utf8');
    try {
      const mixed = await createFileToolset([root], { readOnlyRootPaths: [dataRoot] });

      const readData = await mixed.execute('read_file', { path: join(dataRoot, 'output.txt') });
      expect(readData).toEqual({ ok: true, output: 'data' });

      const writeData = await mixed.execute('write_file', {
        path: join(dataRoot, 'new.txt'),
        content: 'x'
      });
      expect(writeData.ok).toBe(false);
      expect(writeData.error?.code).toBe('PATH_OUTSIDE_ROOT');

      const writeWorkspace = await mixed.execute('write_file', { path: 'ws.txt', content: 'ok' });
      expect(writeWorkspace.ok).toBe(true);
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });
});
