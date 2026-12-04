// @vitest-environment node
/**
 * 输入历史持久化测试：默认空、往返与非法内容回退。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '' } }));

import { loadInputHistory, saveInputHistory } from './input-history-settings';

describe('input history settings', () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-input-history-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('returns an empty list when missing', async () => {
    await expect(loadInputHistory(directory)).resolves.toEqual([]);
  });

  it('round-trips items', async () => {
    await saveInputHistory(['first', 'second'], directory);
    await expect(loadInputHistory(directory)).resolves.toEqual(['first', 'second']);
  });

  it('falls back to empty for invalid content', async () => {
    await writeFile(
      join(directory, 'input-history.json'),
      JSON.stringify({ items: [1, 2] }),
      'utf8'
    );
    await expect(loadInputHistory(directory)).resolves.toEqual([]);
  });
});
