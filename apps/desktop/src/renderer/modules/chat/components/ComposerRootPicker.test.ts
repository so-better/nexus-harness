// @vitest-environment jsdom
/**
 * 工作区入口：运行中禁用切换与退出，未运行时正常触发。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';
import type { SessionRoot } from '@shared/ipc/contracts';

vi.mock('@/composables/use-confirm', () => ({
  useConfirm: () => ({ confirm: async () => true })
}));

import ComposerRootPicker from './ComposerRootPicker.vue';

const root: SessionRoot = {
  id: 'r1',
  sessionId: 's1',
  path: '/tmp/project',
  kind: 'directory',
  access: 'write',
  source: 'session',
  createdAt: 0
};

const flush = async (): Promise<void> => {
  await nextTick();
  await nextTick();
};

const mount = (
  props: Record<string, unknown>
): { app: ReturnType<typeof createApp>; host: HTMLElement } => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(ComposerRootPicker, props);
  app.mount(host);
  return { app, host };
};

describe('ComposerRootPicker disabled', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('disables switch and leave controls while running', async () => {
    const { app, host } = mount({ roots: [root], disabled: true });
    await flush();

    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.n-button')];
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    app.unmount();
  });

  it('emits choose-root when enabled', async () => {
    const onChoose = vi.fn();
    const { app, host } = mount({ roots: [], disabled: false, onChooseRoot: onChoose });
    await flush();

    host
      .querySelector<HTMLButtonElement>('.n-button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();
    expect(onChoose).toHaveBeenCalled();
    app.unmount();
  });
});
