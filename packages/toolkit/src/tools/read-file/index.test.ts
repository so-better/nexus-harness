/**
 * read_file 测试：文本读取、截断与 root 限制。
 */

import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runReadFileTool } from './index';

describe('read_file', () => {
  let root = '';

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nexus-read-')));
    await writeFile(join(root, 'a.txt'), 'hello world');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('reads a text file inside the root', async () => {
    const result = await runReadFileTool({ roots: [root], primaryRoot: root }, { path: 'a.txt' });
    expect(result).toEqual({ ok: true, output: 'hello world' });
  });

  it('returns image files as visual content with a local reference', async () => {
    await writeFile(join(root, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    const result = await runReadFileTool({ roots: [root], primaryRoot: root }, { path: 'pic.png' });
    expect(result.ok).toBe(true);
    expect(result.images?.[0]?.mime).toBe('image/png');
    expect(result.imageRefs?.[0]?.mime).toBe('image/png');
    expect(result.imageRefs?.[0]?.path.endsWith('pic.png')).toBe(true);
    // 默认（非 asReference）也给出解析后的绝对路径
    expect(result.output).toContain(join(root, 'pic.png'));
    expect(result.output).toContain('visual content');
  });

  it('returns an image reference instead of visual content when asReference is set', async () => {
    await writeFile(join(root, 'ref.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    const result = await runReadFileTool(
      { roots: [root], primaryRoot: root },
      { path: 'ref.png', asReference: true }
    );
    expect(result.ok).toBe(true);
    expect(result.images).toBeUndefined();
    expect(result.imageRefs).toBeUndefined();
    const parsed = JSON.parse(result.output) as { path: string; mime: string; bytes: number };
    expect(parsed.mime).toBe('image/png');
    expect(parsed.path.endsWith('ref.png')).toBe(true);
    expect(parsed.bytes).toBe(7);
  });

  it('truncates when maxBytes is exceeded', async () => {
    const result = await runReadFileTool(
      { roots: [root], primaryRoot: root },
      { path: 'a.txt', maxBytes: 5 }
    );
    expect(result.output).toContain('hello');
    expect(result.output).toContain('truncated');
  });

  it('reads the full file when it fits within maxBytes', async () => {
    const content = 'line1\n'.repeat(3_000);
    await writeFile(join(root, 'big.txt'), content);

    const result = await runReadFileTool({ roots: [root], primaryRoot: root }, { path: 'big.txt' });

    expect(result.output).toBe(content);
  });

  it('returns empty output for an empty file', async () => {
    await writeFile(join(root, 'empty.txt'), '');

    const result = await runReadFileTool(
      { roots: [root], primaryRoot: root },
      { path: 'empty.txt' }
    );

    expect(result).toEqual({ ok: true, output: '' });
  });

  it('reads from an offset with a bounded chunk', async () => {
    await writeFile(join(root, 'b.txt'), '0123456789');

    const result = await runReadFileTool(
      { roots: [root], primaryRoot: root },
      { path: 'b.txt', offset: 4, maxBytes: 3 }
    );

    expect(result.output).toContain('456');
    expect(result.output).toContain('truncated');
    expect(result.output).toContain('offset=7');
  });

  it('rejects paths outside the root', async () => {
    await expect(
      runReadFileTool({ roots: [root], primaryRoot: root }, { path: '../outside.txt' })
    ).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' });
  });
});
