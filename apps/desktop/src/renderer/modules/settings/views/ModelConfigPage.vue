<template>
  <div class="nh-model-config-page">
    <div class="nh-model-config-page__inner">
      <NTabs default-value="provider" type="line">
        <NTabPane name="provider" :tab="t('settings.provider')">
          <div class="nh-model-config__pane">
            <p class="nh-model-config__hint">{{ t('settings.providerHint') }}</p>
            <ProviderSettingsPanel @changed="emit('changed')" />
          </div>
        </NTabPane>

        <NTabPane name="image" :tab="t('settings.image')">
          <div class="nh-model-config__pane">
            <p class="nh-model-config__hint">{{ t('settings.imageHint') }}</p>
            <ImageSettingsPanel />
          </div>
        </NTabPane>
      </NTabs>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 模型配置整页：对话模型提供商与图像生成模型，两个 tab 分别复用设置面板。
 * 面板与设置模块的组件 / 校验深度耦合，故整页保留在 settings 模块内，不单独建模块。
 */

import { NTabPane, NTabs } from 'naive-ui';
import { t } from '@/app/i18n';
import ImageSettingsPanel from './ImageSettingsPanel.vue';
import ProviderSettingsPanel from './ProviderSettingsPanel.vue';

const emit = defineEmits<{ changed: [] }>();
</script>

<style scoped lang="less">
@import url('@/styles/page-shell.less');

.nh-model-config-page {
  .nh-page-shell();
}

.nh-model-config-page__inner {
  .nh-page-shell__inner();
  .nh-page-tabs();
}

.nh-model-config__pane {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

.nh-model-config__hint {
  flex: none;
  margin: 0 0 16px;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

// 面板撑满剩余高度；滚动交给各面板自身（列表 / 表单各自滚动），避免双重滚动条
.nh-model-config__pane > :not(.nh-model-config__hint) {
  min-height: 0;
  flex: 1 1 auto;
}
</style>
