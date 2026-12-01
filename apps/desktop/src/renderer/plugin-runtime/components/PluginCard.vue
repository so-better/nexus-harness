<template>
  <article class="nh-plugin-card">
    <div class="nh-plugin-card__identity">
      <div>
        <strong>{{ plugin.name }}</strong>
        <span class="nh-plugin-card__id">{{ plugin.id }} · {{ plugin.version }}</span>
      </div>
      <div class="nh-plugin-card__tags">
        <NTag v-if="plugin.hasMain" size="small" type="warning" :bordered="false">
          {{ t('plugins.mainCode') }}
        </NTag>
        <NTag
          v-if="plugin.shadowDom === false"
          size="small"
          type="warning"
          :bordered="false"
          :title="t('plugins.noShadowHint')"
        >
          {{ t('plugins.noShadow') }}
        </NTag>
        <ExtensionSourceTag
          :source="plugin.source"
          :label="plugin.source === 'builtin' ? t('plugins.builtin') : t('plugins.user')"
        />
      </div>
    </div>
    <p v-if="plugin.description" class="nh-plugin-card__description">{{ plugin.description }}</p>
    <div class="nh-plugin-card__permissions">
      <NTag
        v-for="permission in plugin.permissions"
        :key="permission"
        size="tiny"
        :bordered="false"
      >
        {{ permission }}
      </NTag>
    </div>
    <p v-if="plugin.error" class="nh-plugin-card__error">{{ plugin.error }}</p>
    <PluginSettingsForm v-if="plugin.contributes.settings.length" :plugin="plugin" />
    <div class="nh-plugin-card__actions">
      <NSwitch
        v-if="!plugin.enabled"
        :value="false"
        :loading="busy"
        @update:value="onEnableToggle"
      />
      <NSwitch
        v-else
        :value="true"
        :loading="busy"
        @update:value="(value) => emit('toggle', plugin.id, value)"
      />
      <NButton
        v-if="plugin.source === 'user'"
        text
        size="tiny"
        type="error"
        :loading="busy"
        @click="askRemove"
      >
        <template #icon><AppIcon name="trash" :size="13" /></template>
        {{ t('plugins.delete') }}
      </NButton>
    </div>
  </article>
</template>

<script setup lang="ts">
/**
 * 插件卡片：权限、错误、设置、启停与卸载操作。
 */

import { NButton, NSwitch, NTag } from 'naive-ui';
import type { PluginPublic } from '@shared/plugin';
import { t } from '@/app/i18n';
import { useConfirm } from '@/composables/use-confirm';
import PluginSettingsForm from './PluginSettingsForm.vue';
import ExtensionSourceTag from './ExtensionSourceTag.vue';
import AppIcon from '@/components/AppIcon.vue';

const props = defineProps<{ plugin: PluginPublic; busy: boolean }>();
const emit = defineEmits<{
  toggle: [id: string, enabled: boolean];
  remove: [id: string];
}>();

const { confirm } = useConfirm();

/**
 * 启用插件前二次确认其将获得的权限。
 */
const askEnable = async (): Promise<void> => {
  const ok = await confirm({
    title: t('plugins.enable'),
    content: t('plugins.enableConfirm')
  });
  if (ok) emit('toggle', props.plugin.id, true);
};

/**
 * 处理未启用插件的开关切换；仅开启时进入确认流程。
 */
const onEnableToggle = (value: boolean): void => {
  if (!value) return;
  askEnable().catch((error: unknown) => {
    console.error('启用插件确认失败', error);
  });
};

/**
 * 卸载用户插件前二次确认。
 */
const askRemove = async (): Promise<void> => {
  const ok = await confirm({
    title: t('plugins.uninstall'),
    content: t('plugins.uninstallConfirm')
  });
  if (ok) emit('remove', props.plugin.id);
};
</script>

<style scoped lang="less">
.nh-plugin-card {
  padding: 12px;
  border: 1px solid var(--nh-border-subtle);
  border-radius: 9px;
  // 使用语义 surface：皮肤激活时自动半透明
  background: var(--nh-surface-elevated);
  transition:
    border-color var(--nh-duration-fast) var(--nh-ease-standard),
    box-shadow var(--nh-duration-fast) var(--nh-ease-standard);
}

.nh-plugin-card:hover {
  border-color: color-mix(in srgb, var(--nh-color-accent) 20%, var(--nh-border-subtle));
  box-shadow: var(--nh-shadow-card);
}

.nh-plugin-card__identity {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.nh-plugin-card__identity strong {
  display: block;
  color: var(--nh-color-text-primary);
  font-size: 13px;
}

.nh-plugin-card__id {
  display: block;
  margin-top: 3px;
  color: var(--nh-color-text-secondary);
  font-family: var(--nh-font-mono);
  font-size: 10px;
}

.nh-plugin-card__tags {
  display: flex;
  flex: none;
  gap: 6px;
}

.nh-plugin-card__tags :deep(.n-tag) {
  --n-height: auto;
  --n-padding: 4px 8px;

  border-radius: 1000px;
  font-size: 12px;
  line-height: 1.5;
  letter-spacing: 0.01em;
}

.nh-plugin-card__description {
  margin: 8px 0 0;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-plugin-card__permissions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.nh-plugin-card__permissions :deep(.n-tag) {
  --n-height: auto;
  --n-padding: 2px 8px;

  border-radius: 6px;
  font-size: 10px;
  line-height: 1.5;
  letter-spacing: 0.01em;
}

.nh-plugin-card__error {
  margin: 8px 0 0;
  color: var(--nh-color-danger);
  font-size: 12px;
}

.nh-plugin-card__actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
</style>
