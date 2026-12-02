// @vitest-environment jsdom
/**
 * useConfirm：Promise 化确认，支持 onConfirm 期间保持弹窗打开。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface DialogCall {
  onPositiveClick: () => void | Promise<void>;
  onNegativeClick: () => void;
  onClose: () => void;
  positiveButtonProps: { loading: boolean; disabled: boolean };
}

const state = vi.hoisted(() => ({ calls: [] as DialogCall[] }));

vi.mock('naive-ui', () => ({
  useDialog: () => ({
    info: (options: DialogCall) => {
      state.calls.push(options);
    },
    warning: (options: DialogCall) => {
      state.calls.push(options);
    }
  })
}));

import { useConfirm } from './use-confirm';

describe('useConfirm', () => {
  beforeEach(() => {
    state.calls.length = 0;
  });

  it('resolves true on positive click without onConfirm', async () => {
    const { confirm } = useConfirm();
    const pending = confirm({ title: 'title' });

    expect(state.calls).toHaveLength(1);
    state.calls[0]?.onPositiveClick();
    await expect(pending).resolves.toBe(true);
  });

  it('keeps the dialog open until onConfirm resolves', async () => {
    const { confirm } = useConfirm();
    let finished = false;
    const pending = confirm({
      title: 'title',
      onConfirm: async () => {
        await Promise.resolve();
        finished = true;
      }
    });

    const returned = state.calls[0]?.onPositiveClick();
    expect(finished).toBe(false);
    expect(state.calls[0]?.positiveButtonProps.loading).toBe(true);
    expect(state.calls[0]?.positiveButtonProps.disabled).toBe(true);
    await returned;
    expect(finished).toBe(true);
    await expect(pending).resolves.toBe(true);
  });

  it('resolves false on cancel', async () => {
    const { confirm } = useConfirm();
    const pending = confirm({ title: 'title' });

    state.calls[0]?.onNegativeClick();
    await expect(pending).resolves.toBe(false);
  });

  it('keeps the dialog open when onConfirm rejects and settles after close', async () => {
    const { confirm } = useConfirm();
    const pending = confirm({
      title: 'title',
      onConfirm: () => Promise.reject(new Error('boom'))
    });

    const returned = state.calls[0]?.onPositiveClick();
    await expect(returned as Promise<void>).rejects.toThrow('boom');
    expect(state.calls[0]?.positiveButtonProps.loading).toBe(false);
    expect(state.calls[0]?.positiveButtonProps.disabled).toBe(false);
    state.calls[0]?.onClose();
    await expect(pending).resolves.toBe(false);
  });

  it('settles only once', async () => {
    const { confirm } = useConfirm();
    const pending = confirm({ title: 'title' });

    state.calls[0]?.onNegativeClick();
    state.calls[0]?.onPositiveClick();
    await expect(pending).resolves.toBe(false);
  });
});
