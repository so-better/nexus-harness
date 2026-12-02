// @vitest-environment jsdom
/**
 * 设置弹窗：记忆已迁至左侧导航整页，弹窗不再包含「记忆」标签。
 */
import { createApp, h, type Component } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { stubComponent } = vi.hoisted(() => ({
  stubComponent: { name: 'Stub', render: () => null } as Component
}));

vi.mock('naive-ui', () => {
  const slotDiv = (className: string, slots: { default?: () => unknown }): unknown =>
    h('div', { class: className }, { default: () => slots.default?.() });
  return {
    NModal: {
      name: 'NModal',
      props: ['show'],
      setup: (_props: unknown, { slots }: { slots: { default?: () => unknown } }) => () =>
        slotDiv('modal', slots)
    },
    NTabs: {
      name: 'NTabs',
      setup: (_props: unknown, { slots }: { slots: { default?: () => unknown } }) => () =>
        slotDiv('tabs', slots)
    },
    NTabPane: {
      name: 'NTabPane',
      props: ['name', 'tab'],
      setup: (props: { name: string; tab: string }) => () =>
        h('div', { class: 'tab', 'data-name': props.name }, String(props.tab))
    }
  };
});

vi.mock('./AppearanceSettings.vue', () => ({ default: stubComponent }));
vi.mock('./CacheSettings.vue', () => ({ default: stubComponent }));
vi.mock('./GeneralSettings.vue', () => ({ default: stubComponent }));
vi.mock('./ProviderSettingsPanel.vue', () => ({ default: stubComponent }));
vi.mock('./TerminalSettingsPanel.vue', () => ({ default: stubComponent }));
vi.mock('./ImageSettingsPanel.vue', () => ({ default: stubComponent }));
vi.mock('./MigrationSettings.vue', () => ({ default: stubComponent }));
vi.mock('./ShortcutsSettings.vue', () => ({ default: stubComponent }));

import { t } from '@/app/i18n';
import SettingsModal from './SettingsModal.vue';

let app: ReturnType<typeof createApp> | undefined;

const mountModal = (): HTMLElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  app = createApp({
    render: () => h(SettingsModal, { show: true, version: '0.0.0', busy: false })
  });
  app.mount(host);
  return host;
};

describe('SettingsModal', () => {
  afterEach(() => {
    app?.unmount();
    app = undefined;
    document.body.innerHTML = '';
  });

  it('renders the non-memory tabs and no longer includes the memory tab', () => {
    const host = mountModal();
    const tabs = [...host.querySelectorAll('.tab')].map((node) => node.textContent);

    expect(tabs).toContain(t('settings.general'));
    expect(tabs).toContain(t('settings.provider'));
    expect(tabs).not.toContain('记忆');
    expect(host.querySelector('.tab[data-name="memory"]')).toBeNull();
  });
});
