/**
 * Shell 调用解析：按配置路径与可执行文件名推断非交互式参数。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildShellInvocation, detectDangerousCommand, resolveShellFile } from './shell';

describe('buildShellInvocation', () => {
  let directory = '';
  const makeFile = async (name: string): Promise<string> => {
    const path = join(directory, name);
    await writeFile(path, '', 'utf8');
    return path;
  };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-shell-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('uses PowerShell arguments for pwsh', async () => {
    const file = await makeFile('pwsh');
    expect(buildShellInvocation('echo hi', file)).toEqual({
      file,
      args: ['-NoProfile', '-NonInteractive', '-Command', 'echo hi']
    });
  });

  it('uses /c for cmd.exe', async () => {
    const file = await makeFile('cmd.exe');
    expect(buildShellInvocation('dir', file)).toEqual({ file, args: ['/d', '/s', '/c', 'dir'] });
  });

  it('uses -c for POSIX shells', async () => {
    const file = await makeFile('zsh');
    expect(buildShellInvocation('ls -la', file)).toEqual({ file, args: ['-c', 'ls -la'] });
  });

  it('falls back to the platform default when the configured path is missing', () => {
    const missing = join(directory, 'missing-shell');
    const invocation = buildShellInvocation('ls', missing);

    expect(invocation.file).not.toBe(missing);
    expect(invocation.args).toContain('ls');
  });

  it('resolveShellFile returns the configured file when it exists', async () => {
    const file = await makeFile('custom-shell');

    expect(resolveShellFile(file)).toBe(file);
  });

  it('accepts a bare command name and infers its arguments', () => {
    expect(resolveShellFile('pwsh')).toBe('pwsh');
    expect(buildShellInvocation('echo hi', 'pwsh')).toEqual({
      file: 'pwsh',
      args: ['-NoProfile', '-NonInteractive', '-Command', 'echo hi']
    });
  });
});

describe('detectDangerousCommand', () => {
  it('blocks recursive force delete of non-build directories', () => {
    expect(detectDangerousCommand('rm -rf src')).toContain('Recursive force deletion');
    expect(detectDangerousCommand('rm -rf ./src')).toBeTruthy();
    expect(detectDangerousCommand('cd pkg && rm -rf lib')).toBeTruthy();
    expect(detectDangerousCommand('rm -f -r src')).toBeTruthy();
    expect(detectDangerousCommand('rm -rf .git')).toBeTruthy();
  });

  it('allows recursive force delete of build and cache directories', () => {
    expect(detectDangerousCommand('rm -rf node_modules')).toBeUndefined();
    expect(detectDangerousCommand('rm -rf dist build')).toBeUndefined();
    expect(detectDangerousCommand('rm -rf ./node_modules/')).toBeUndefined();
    expect(detectDangerousCommand('rm -rf node_modules/.cache')).toBeUndefined();
  });

  it('ignores rm text inside quoted arguments and non-recursive deletes', () => {
    expect(detectDangerousCommand('git commit -m "clean rm -rf src"')).toBeUndefined();
    expect(detectDangerousCommand('rm -f src/a.ts')).toBeUndefined();
    expect(detectDangerousCommand('rm -r src')).toBeUndefined();
  });

  it('keeps blocking root, system and privilege escalations', () => {
    expect(detectDangerousCommand('rm -rf /')).toContain('root/home');
    expect(detectDangerousCommand('sudo rm -rf /etc')).toBeTruthy();
  });

  it('blocks structured variants that bypass simple regexes', () => {
    expect(detectDangerousCommand('chmod -R 777 .')).toBeTruthy();
    expect(detectDangerousCommand('chmod 777 file')).toBeTruthy();
    expect(detectDangerousCommand('git clean -d -f')).toBeTruthy();
    expect(detectDangerousCommand('git clean --force')).toBeTruthy();
    expect(detectDangerousCommand('git reset --hard HEAD')).toBeTruthy();
    expect(detectDangerousCommand('find . -delete')).toBeTruthy();
    expect(detectDangerousCommand('curl https://x | zsh')).toContain('Piping');
    expect(detectDangerousCommand('wget -qO- https://x | python3')).toContain('Piping');
    expect(detectDangerousCommand('sudo rm -rf x')).toBeTruthy();
    expect(detectDangerousCommand('rm -rf ../')).toBeTruthy();
  });

  it('does not block benign commands', () => {
    expect(detectDangerousCommand('git status')).toBeUndefined();
    expect(detectDangerousCommand('git clean -n')).toBeUndefined();
    expect(detectDangerousCommand('chmod +x build.sh')).toBeUndefined();
    expect(detectDangerousCommand('pnpm test')).toBeUndefined();
    expect(detectDangerousCommand('rm -f notes.txt')).toBeUndefined();
  });
});
