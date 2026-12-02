<template>
  <div class="nh-provider-actions">
    <NButton tertiary @click="emit('cancel')">
      {{ t('settings.cancel') }}
    </NButton>
    <NButton type="primary" :loading="saving" :disabled="disabled" @click="emit('save')">
      <template #icon>
        <AppIcon name="check" :size="14" />
      </template>
      {{ t('settings.save') }}
    </NButton>
  </div>
</template>

<script setup lang="ts">
/**
 * Provider 表单底部操作：取消与保存。
 */

import { NButton } from 'naive-ui';
import { t } from '@/app/i18n';
import AppIcon from '@/components/AppIcon.vue';

defineProps<{ saving: boolean; disabled?: boolean }>();

const emit = defineEmits<{ cancel: []; save: [] }>();
</script>

<style scoped lang="less">
.nh-provider-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
</style>
