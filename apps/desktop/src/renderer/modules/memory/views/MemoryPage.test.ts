// @vitest-environment jsdom
/**
 * 记忆整页：复用整页壳渲染 MemorySettings。
 */
import { createApp, h, nextTick } from 'vue';
import { NDialogProvider, NMessageProvider } from 'naive-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryItem } from '@shared/memory';

const api = vi.hoisted(() => ({
  listMemories: vi.fn(async (): Promise<MemoryItem[]> => []),
  getMemorySettings: vi.fn(async () => ({ autoCapture: true, retrieval: true })),
  setMemorySettings: vi.fn(async (settings: unknown) => settings),
  removeMemory: vi.fn(async () => true),
  rebuildMemoryIndex: vi.fn(async () => true),
  subscribeMemoryChanges: vi.fn(() => () => undefined)
}));

vi.mock('@/app/memory.api', () => api);

import MemoryPage from './MemoryPage.vue';

const flush = async (): Promise<void> => {
  await nextTick();
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await nextTick();
};

let app: ReturnType<typeof createApp> | undefined;

describe('MemoryPage', () => {
  afterEach(() => {
    app?.unmount();
    app = undefined;
    document.body.innerHTML = '';
  });

  it('renders the shared page shell wrapping the memory settings', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({
      render: () =>
        h(NMessageProvider, null, {
          default: () =>
            h(NDialogProvider, null, {
              default: () => h(MemoryPage)
            })
        })
    });
    app.mount(host);
    await flush();

    expect(host.querySelector('.nh-memory-page')).not.toBeNull();
    expect(host.querySelector('.nh-memory-page__inner')).not.toBeNull();
    expect(host.querySelector('.nh-memory')).not.toBeNull();
  });
});
