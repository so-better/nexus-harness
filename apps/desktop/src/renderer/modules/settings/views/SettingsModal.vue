<template>
  <NModal
    :show="show"
    preset="card"
    class="nh-settings"
    style="width: min(760px, calc(100vw - 48px))"
    :title="t('settings.title')"
    :bordered="false"
    @update:show="emit('update:show', $event)"
  >
    <NTabs default-value="general" type="line">
      <NTabPane name="general" :tab="t('settings.general')">
        <GeneralSettings :version="version" />
      </NTabPane>

      <NTabPane name="appearance" :tab="t('settings.appearance')">
        <AppearanceSettings />
      </NTabPane>

      <NTabPane name="terminal" :tab="t('settings.terminal')">
        <TerminalSettingsPanel />
      </NTabPane>

      <NTabPane name="shortcuts" :tab="t('settings.shortcuts')">
        <ShortcutsSettings />
      </NTabPane>

      <NTabPane name="cache" :tab="t('settings.cache')">
        <CacheSettings :busy="busy" />
      </NTabPane>

      <NTabPane name="migration" :tab="t('settings.migration')">
        <MigrationSettings :busy="busy" />
      </NTabPane>
    </NTabs>
  </NModal>
</template>

<script setup lang="ts">
/**
 * 设置弹窗：通用、外观、终端、快捷键、缓存与迁移；模型与记忆已迁至左侧导航整页。
 */

import { NModal, NTabPane, NTabs } from 'naive-ui';
import { t } from '@/app/i18n';
import AppearanceSettings from './AppearanceSettings.vue';
import CacheSettings from './CacheSettings.vue';
import GeneralSettings from './GeneralSettings.vue';
import TerminalSettingsPanel from './TerminalSettingsPanel.vue';
import MigrationSettings from './MigrationSettings.vue';
import ShortcutsSettings from './ShortcutsSettings.vue';

defineProps<{
  show: boolean;
  version: string;
  busy: boolean;
}>();

const emit = defineEmits<{ 'update:show': [show: boolean] }>();
</script>
