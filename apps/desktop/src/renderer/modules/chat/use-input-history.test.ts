// @vitest-environment node
/**
 * 输入历史控制器：加载一次、去空白与连续重复、长度与条数上限、保存失败静默。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_INPUT_HISTORY_ITEMS, MAX_INPUT_HISTORY_ITEM_LENGTH } from '@shared/ipc/contracts';

const api = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));

vi.mock('./api/input-history.api', () => ({
  loadInputHistory: api.load,
  saveInputHistory: api.save
}));

import { useInputHistory } from './use-input-history';

describe('useInputHistory', () => {
  beforeEach(() => {
    api.load.mockReset();
    api.save.mockReset();
    api.load.mockResolvedValue([]);
    api.save.mockImplementation(async (items: string[]) => items);
  });

  it('loads once on the first ensureLoaded', async () => {
    api.load.mockResolvedValue(['a', 'b']);
    const history = useInputHistory();
    await history.ensureLoaded();
    await history.ensureLoaded();
    expect(api.load).toHaveBeenCalledTimes(1);
    expect(history.items.value).toEqual(['a', 'b']);
  });

  it('falls back to empty when loading fails', async () => {
    api.load.mockRejectedValue(new Error('boom'));
    const history = useInputHistory();
    await history.ensureLoaded();
    expect(history.items.value).toEqual([]);
  });

  it('pushes trimmed values, skips empty and consecutive duplicates, and persists', async () => {
    const history = useInputHistory();
    await history.ensureLoaded();
    history.push('  hello  ');
    history.push('hello');
    history.push('world');
    history.push('   ');
    expect(history.items.value).toEqual(['hello', 'world']);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save).toHaveBeenLastCalledWith(['hello', 'world']);
  });

  it('caps the single item length', async () => {
    const history = useInputHistory();
    await history.ensureLoaded();
    history.push('x'.repeat(MAX_INPUT_HISTORY_ITEM_LENGTH + 5));
    expect(history.items.value[0]).toHaveLength(MAX_INPUT_HISTORY_ITEM_LENGTH);
  });

  it('keeps only the most recent items', async () => {
    const history = useInputHistory();
    await history.ensureLoaded();
    for (let index = 0; index < MAX_INPUT_HISTORY_ITEMS + 5; index += 1) {
      history.push(`p${index}`);
    }
    expect(history.items.value).toHaveLength(MAX_INPUT_HISTORY_ITEMS);
    expect(history.items.value[0]).toBe('p5');
  });

  it('ignores save failures', async () => {
    api.save.mockRejectedValue(new Error('disk'));
    const history = useInputHistory();
    await history.ensureLoaded();
    expect(() => history.push('hello')).not.toThrow();
    expect(history.items.value).toEqual(['hello']);
  });
});
