// @vitest-environment jsdom
/**
 * 导出会话：渲染层确认、防重复打开与确认后只导出一次。
 */
import { ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ConfirmCall {
  content: string;
  type: string;
  onConfirm?: () => void | Promise<void>;
}

const state = vi.hoisted(() => ({
  confirmCalls: [] as ConfirmCall[],
  confirmResolvers: [] as Array<(value: boolean) => void>,
  exportSession: vi.fn(async () => ({ saved: true }))
}));

vi.mock('pinia', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    storeToRefs: (store: Record<string, unknown>) => store
  };
});

vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn() })
}));

// 模拟真实 useConfirm：确认时执行 onConfirm（导出动作保持弹窗打开的语义）
vi.mock('@/composables/use-confirm', () => ({
  useConfirm: () => ({
    confirm: (options: ConfirmCall) =>
      new Promise<boolean>((resolve) => {
        state.confirmCalls.push(options);
        state.confirmResolvers.push((value) => {
          if (value && options.onConfirm) {
            Promise.resolve(options.onConfirm()).then(
              () => resolve(true),
              () => resolve(false)
            );
            return;
          }
          resolve(value);
        });
      })
  })
}));

vi.mock('@/modules/session/stores/session.store', () => ({
  useSessionStore: () => ({
    activeId: ref('session-1'),
    sessions: ref([{ id: 'session-1' }])
  })
}));

vi.mock('@/modules/chat/stores/chat.store', () => ({
  useChatStore: () => ({ providerId: ref('provider-1'), modelId: ref('model-1') })
}));

vi.mock('@/modules/session/api/session.api', () => ({
  exportSession: state.exportSession
}));

import { useMainSessionActions } from './use-main-session-actions';
import { t } from '@/app/i18n';

describe('useMainSessionActions export', () => {
  beforeEach(() => {
    state.confirmCalls.length = 0;
    state.confirmResolvers.length = 0;
    state.exportSession.mockClear();
  });

  it('clears the busy state when export confirmation is cancelled', async () => {
    const actions = useMainSessionActions();
    const pending = actions.exportActiveSession('markdown');

    expect(actions.exporting.value).toBe(true);
    state.confirmResolvers[0]?.(false);
    await pending;
    expect(actions.exporting.value).toBe(false);
    expect(state.exportSession).not.toHaveBeenCalled();
  });

  it('opens one renderer confirmation and exports once after approval', async () => {
    const actions = useMainSessionActions();
    const first = actions.exportActiveSession('markdown');
    const second = actions.exportActiveSession('html');

    expect(state.confirmCalls).toHaveLength(1);
    const options = state.confirmCalls[0];
    expect(options?.content).toContain('MARKDOWN');
    expect(state.exportSession).not.toHaveBeenCalled();

    state.confirmResolvers[0]?.(true);
    await first;
    await second;
    expect(state.exportSession).toHaveBeenCalledTimes(1);
    expect(state.exportSession).toHaveBeenCalledWith('session-1', 'markdown');
  });

  it('warns JSON metadata export is not redacted instead of claiming redaction', async () => {
    const actions = useMainSessionActions();
    const pending = actions.exportActiveSession('json');

    const options = state.confirmCalls[0];
    expect(options?.content).toContain(t('session.exportMetadataWarn'));
    expect(options?.content).not.toContain(t('session.exportConfirmContent'));

    state.confirmResolvers[0]?.(false);
    await pending;
  });

  it('shows the redaction hint for human-readable exports', async () => {
    const actions = useMainSessionActions();
    const pending = actions.exportActiveSession('markdown');

    const options = state.confirmCalls[0];
    expect(options?.content).toContain(t('session.exportConfirmContent'));
    expect(options?.content).not.toContain(t('session.exportMetadataWarn'));

    state.confirmResolvers[0]?.(false);
    await pending;
  });
});
