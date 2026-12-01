// @vitest-environment jsdom
/**
 * 会话状态同步：未加载事件时不得把侧栏状态覆盖为空闲，加载后按投影状态回写。
 */
import { nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { ChatProjection } from '@/modules/chat/types';
import type { useSessionStore } from '@/modules/session/stores/session.store';
import { useSessionStatusSync } from './use-session-status';

/**
 * 构造只含 status 的最小投影，供状态同步读取。
 */
const projectionWith = (status: ChatProjection['status']): ChatProjection =>
  ({ status }) as unknown as ChatProjection;

describe('useSessionStatusSync', () => {
  it('未加载事件时不回写状态，避免切换会话闪烁成空闲', async () => {
    const setLocalStatus = vi.fn();
    const sessions = { setLocalStatus } as unknown as ReturnType<typeof useSessionStore>;
    const projection = ref(projectionWith('completed'));
    const activeId = ref<string | undefined>('s1');
    const isLoaded = ref(false);

    useSessionStatusSync(sessions, projection, activeId, isLoaded);
    await nextTick();
    expect(setLocalStatus).not.toHaveBeenCalled();

    projection.value = projectionWith('idle');
    await nextTick();
    expect(setLocalStatus).not.toHaveBeenCalled();
  });

  it('加载完成后按投影状态回写并做状态映射', async () => {
    const setLocalStatus = vi.fn();
    const sessions = { setLocalStatus } as unknown as ReturnType<typeof useSessionStore>;
    const projection = ref(projectionWith('idle'));
    const activeId = ref<string | undefined>('s1');
    const isLoaded = ref(false);

    useSessionStatusSync(sessions, projection, activeId, isLoaded);
    await nextTick();

    isLoaded.value = true;
    projection.value = projectionWith('cancelled');
    await nextTick();
    expect(setLocalStatus).toHaveBeenCalledWith('s1', 'interrupted');
  });

  it('已加载会话在挂载时立即同步一次', async () => {
    const setLocalStatus = vi.fn();
    const sessions = { setLocalStatus } as unknown as ReturnType<typeof useSessionStore>;
    const projection = ref(projectionWith('completed'));
    const activeId = ref<string | undefined>('s2');
    const isLoaded = ref(true);

    useSessionStatusSync(sessions, projection, activeId, isLoaded);
    await nextTick();
    expect(setLocalStatus).toHaveBeenCalledWith('s2', 'completed');
  });
});
