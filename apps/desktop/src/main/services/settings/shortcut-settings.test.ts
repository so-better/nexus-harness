/**
 * 快捷键覆盖设置测试：默认空、保存往返与无效内容回退。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadShortcutOverrides, saveShortcutOverrides } from './shortcut-settings';

describe('shortcut overrides settings', () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-shortcut-settings-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('defaults to empty overrides', async () => {
    await expect(loadShortcutOverrides(directory)).resolves.toEqual({});
  });

  it('persists and reloads overrides', async () => {
    await saveShortcutOverrides({ 'session.new': 'CmdOrCtrl+Shift+N' }, directory);
    await expect(loadShortcutOverrides(directory)).resolves.toEqual({
      'session.new': 'CmdOrCtrl+Shift+N'
    });
  });

  it('falls back to empty when the file is invalid', async () => {
    await writeFile(join(directory, 'shortcuts.json'), '{ not json', 'utf8');
    await expect(loadShortcutOverrides(directory)).resolves.toEqual({});
  });
});
