// @vitest-environment jsdom
/**
 * 模型配置整页：两个 tab 分别指向模型提供商与图像生成面板。
 */
import { createApp, h, type Component } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { stubComponent } = vi.hoisted(() => ({
  stubComponent: { name: 'Stub', render: () => null } as Component
}));

vi.mock('./ProviderSettingsPanel.vue', () => ({ default: stubComponent }));
vi.mock('./ImageSettingsPanel.vue', () => ({ default: stubComponent }));

import { t } from '@/app/i18n';
import ModelConfigPage from './ModelConfigPage.vue';

let app: ReturnType<typeof createApp> | undefined;

describe('ModelConfigPage', () => {
  afterEach(() => {
    app?.unmount();
    app = undefined;
    document.body.innerHTML = '';
  });

  it('renders the provider and image tabs inside the page shell', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    app = createApp({ render: () => h(ModelConfigPage) });
    app.mount(host);

    const labels = [...host.querySelectorAll('.n-tabs-tab')].map((node) => node.textContent?.trim());
    expect(labels).toContain(t('settings.provider'));
    expect(labels).toContain(t('settings.image'));
    expect(host.querySelector('.nh-model-config-page__inner')).not.toBeNull();
  });
});
