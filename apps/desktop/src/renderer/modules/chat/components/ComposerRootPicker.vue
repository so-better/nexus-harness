<template>
  <div class="nh-workspace-picker">
    <NButton
      text
      :disabled="disabled"
      :title="disabled ? t('app.workspaceLockedHint') : undefined"
      @click="emit('choose-root')"
    >
      <template #icon>
        <AppIcon :name="roots.length ? 'folder' : 'plus'" />
      </template>
      {{ label }}
    </NButton>
    <NTooltip v-if="roots[0]" placement="top">
      <template #trigger>
        <NButton
          size="tiny"
          secondary
          :disabled="disabled"
          :aria-label="t('app.leaveWorkspace')"
          @click="askRemoveRoot"
        >
          <template #icon>
            <AppIcon name="close" :size="12" />
          </template>
        </NButton>
      </template>
      {{ disabled ? t('app.workspaceLockedHint') : t('app.leaveWorkspace') }}
    </NTooltip>
  </div>
</template>

<script setup lang="ts">
/**
 * 工作区入口：未选择时显示添加入口，已选择时显示目录名并可重新选择。
 */

import { computed } from 'vue';
import { NButton, NTooltip } from 'naive-ui';
import type { SessionRoot } from '@shared/ipc/contracts';
import { t } from '@/app/i18n';
import AppIcon from '@/components/AppIcon.vue';
import { useConfirm } from '@/composables/use-confirm';

const props = defineProps<{ roots: SessionRoot[]; disabled?: boolean }>();
const emit = defineEmits<{ 'choose-root': []; 'remove-root': [rootId: string] }>();

const { confirm } = useConfirm();

/**
 * 移除当前工作区 root 前二次确认。
 */
const askRemoveRoot = async (): Promise<void> => {
  const root = props.roots[0];
  if (!root) return;
  const ok = await confirm({
    title: t('app.leaveWorkspace'),
    content: t('app.confirmLeaveWorkspace')
  });
  if (ok) emit('remove-root', root.id);
};

const rootName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const label = computed(() =>
  props.roots[0]
    ? `${t('app.selectedWorkspace')}${rootName(props.roots[0].path)}`
    : t('app.addWorkspace')
);
</script>

<style scoped lang="less">
.nh-workspace-picker {
  display: flex;
  align-items: center;
  gap: 4px;
}
</style>
