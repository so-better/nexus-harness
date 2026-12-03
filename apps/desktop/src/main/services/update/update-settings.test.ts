/**
 * 更新检查偏好测试：默认开启、持久化关闭与非法文件回退。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadUpdateAutoCheck, saveUpdateAutoCheck } from './update-settings';

describe('update settings', () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-update-settings-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('defaults to enabled when no setting exists', async () => {
    await expect(loadUpdateAutoCheck(directory)).resolves.toBe(true);
  });

  it('persists a disabled preference', async () => {
    await saveUpdateAutoCheck(false, directory);
    await expect(loadUpdateAutoCheck(directory)).resolves.toBe(false);
  });

  it('persists re-enabling', async () => {
    await saveUpdateAutoCheck(false, directory);
    await saveUpdateAutoCheck(true, directory);
    await expect(loadUpdateAutoCheck(directory)).resolves.toBe(true);
  });

  it('falls back to enabled for malformed files', async () => {
    await writeFile(join(directory, 'update.json'), 'not json', 'utf8');
    await expect(loadUpdateAutoCheck(directory)).resolves.toBe(true);
  });

  it('falls back to enabled when the field is missing', async () => {
    await writeFile(join(directory, 'update.json'), '{"other":1}', 'utf8');
    await expect(loadUpdateAutoCheck(directory)).resolves.toBe(true);
  });
});
