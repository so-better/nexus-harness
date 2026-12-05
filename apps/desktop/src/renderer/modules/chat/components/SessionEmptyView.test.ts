// @vitest-environment jsdom
/**
 * 空状态输入区：把无人值守状态与切换事件透传给 ComposerBox。
 * 这里 stub 掉 ComposerBox 与插件插槽，只验证透传链路，避免引入重型依赖。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick } from 'vue';

vi.mock('@/plugin-runtime/components/PluginSlot.vue', () => ({
  default: { name: 'PluginSlotStub', render: () => null }
}));

vi.mock('./ComposerBox.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return {
    default: define({
      name: 'ComposerBoxStub',
      props: {
        disabled: Boolean,
        disabledReason: String,
        running: Boolean,
        roots: Array,
        providers: Array,
        models: Array,
        mode: String,
        approvalPolicy: String,
        unattended: Boolean,
        sessionId: String,
        ensureSession: Function,
        providerId: String,
        modelId: String
      },
      emits: [
        'send',
        'stop',
        'choose-root',
        'remove-root',
        'update-provider',
        'update-model',
        'update-mode',
        'update-approval-policy',
        'update-unattended',
        'open-models'
      ],
      setup(props, { emit }) {
        return () =>
          render('div', { class: 'stub-composer' }, [
            render('span', { class: 'stub-unattended' }, props.unattended ? 'on' : 'off'),
            render('button', {
              class: 'stub-toggle',
              onClick: () => emit('update-unattended', true)
            })
          ]);
      }
    })
  };
});

import SessionEmptyView from './SessionEmptyView.vue';

const flush = async (): Promise<void> => {
  await nextTick();
  await nextTick();
};

const mountEmptyView = (
  extra: Record<string, unknown> = {}
): { app: ReturnType<typeof createApp>; host: HTMLElement } => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createApp(SessionEmptyView, {
    running: false,
    roots: [],
    providers: [],
    models: [],
    mode: 'build',
    approvalPolicy: 'ask',
    ensureSession: async () => undefined,
    ...extra
  });
  app.mount(host);
  return { app, host };
};

describe('SessionEmptyView unattended', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('forwards the unattended state to the composer', async () => {
    const { app, host } = mountEmptyView({ unattended: true });
    await flush();

    expect(host.querySelector('.stub-unattended')?.textContent).toBe('on');
    app.unmount();
  });

  it('re-emits update-unattended from the composer', async () => {
    const onUnattended = vi.fn();
    const { app, host } = mountEmptyView({
      unattended: false,
      onUpdateUnattended: onUnattended
    });
    await flush();

    host.querySelector('.stub-toggle')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flush();

    expect(onUnattended).toHaveBeenCalledWith(true);
    app.unmount();
  });
});
