<template>
  <section class="nh-extension-panel">
    <div class="nh-extension-panel__header">
      <p>{{ t('skills.hint') }}</p>
      <div class="nh-extension-panel__actions">
        <NButton type="primary" :loading="busy" @click="importSkill">
          <template #icon><AppIcon name="upload" :size="14" /></template>
          {{ t('skills.import') }}
        </NButton>
        <NButton type="primary" secondary :loading="loading" @click="load">
          <template #icon><AppIcon name="refresh" :size="14" /></template>
          {{ t('skills.refresh') }}
        </NButton>
        <NButton secondary @click="openFolder">
          <template #icon><AppIcon name="folder" :size="14" /></template>
          {{ t('skills.openDirectory') }}
        </NButton>
      </div>
    </div>
    <NInput
      v-model:value="query"
      class="nh-extension-panel__search"
      clearable
      :placeholder="t('skills.searchPlaceholder')"
    >
      <template #prefix>
        <AppIcon name="search" :size="14" />
      </template>
    </NInput>
    <div v-if="skills.length" class="nh-extension-summary">
      <span class="nh-extension-summary__title">{{ t('skills.tab') }}</span>
      <span class="nh-extension-summary__count">{{ skills.length }}</span>
      <span class="nh-extension-summary__spacer" />
      <span class="nh-extension-chip">{{ builtinCount }} {{ t('skills.builtin') }}</span>
      <span class="nh-extension-chip">{{ userCount }} {{ t('skills.user') }}</span>
    </div>
    <NEmpty v-if="!skills.length" class="nh-extension-empty" :description="t('skills.empty')">
      <template #icon><AppIcon name="spark" :size="30" /></template>
      <template #extra>
        <NButton type="primary" :loading="busy" @click="importSkill">
          <template #icon><AppIcon name="upload" :size="14" /></template>
          {{ t('skills.import') }}
        </NButton>
      </template>
    </NEmpty>
    <NEmpty
      v-else-if="!filteredSkills.length"
      class="nh-extension-empty"
      :description="t('skills.searchEmpty')"
    >
      <template #icon><AppIcon name="search" :size="30" /></template>
    </NEmpty>
    <div v-else class="nh-extension-list">
      <article v-for="skill in filteredSkills" :key="skill.id" class="nh-extension-item">
        <div class="nh-extension-item__top">
          <div>
            <strong>{{ skill.name }}</strong>
            <span class="nh-extension-item__id">{{ skill.id }} · v{{ skill.version }}</span>
          </div>
          <ExtensionSourceTag
            :source="skill.source"
            :label="skill.source === 'builtin' ? t('skills.builtin') : t('skills.user')"
          />
        </div>
        <p v-if="skill.description" class="nh-extension-item__description">
          {{ skill.description }}
        </p>
        <div v-if="skill.tags.length" class="nh-extension-item__tags">
          <NTag
            v-for="tag in skill.tags"
            :key="tag"
            class="nh-extension-item__tag"
            size="tiny"
            :bordered="false"
          >
            {{ tag }}
          </NTag>
        </div>
        <div v-if="skill.source !== 'builtin'" class="nh-extension-item__actions">
          <NButton
            text
            size="tiny"
            type="error"
            :loading="deleting === skill.id"
            @click="askRemoveSkill(skill.id)"
          >
            <template #icon><AppIcon name="trash" :size="13" /></template>
            {{ t('skills.delete') }}
          </NButton>
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 扩展页 Skill 列表：导入包含 SKILL.md 的目录、刷新与删除。
 */

import { computed, onMounted, ref } from 'vue';
import { NButton, NEmpty, NInput, NTag, useMessage } from 'naive-ui';
import type { SkillSummary } from '@shared/skills';
import { t } from '@/app/i18n';
import AppIcon from '@/components/AppIcon.vue';
import { useConfirm } from '@/composables/use-confirm';
import ExtensionSourceTag from './ExtensionSourceTag.vue';
import { deleteSkill, importSkillDirectory, listSkills } from '@/modules/chat/api/skills.api';
import { openDataLocation } from '@/app/data-location.api';

const message = useMessage();
const { confirm } = useConfirm();
const skills = ref<SkillSummary[]>([]);
const loading = ref(false);
const busy = ref(false);
const deleting = ref<string>();
const query = ref('');

const load = async (): Promise<void> => {
  loading.value = true;
  try {
    skills.value = await listSkills();
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('skills.loadFailed'));
  } finally {
    loading.value = false;
  }
};

const openFolder = async (): Promise<void> => {
  try {
    await openDataLocation('skills');
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('extensions.openFailed'));
  }
};

const importSkill = async (): Promise<void> => {
  busy.value = true;
  try {
    const next = await importSkillDirectory();
    if (!next) return;
    skills.value = next;
    message.success(t('skills.imported'));
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('skills.importFailed'));
  } finally {
    busy.value = false;
  }
};

const removeSkill = async (id: string): Promise<void> => {
  deleting.value = id;
  try {
    skills.value = await deleteSkill(id);
    message.success(t('skills.deleted'));
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('skills.deleteFailed'));
  } finally {
    deleting.value = undefined;
  }
};

/**
 * 删除前弹出二次确认，确认后再执行删除。
 */
const askRemoveSkill = async (id: string): Promise<void> => {
  const ok = await confirm({ title: t('skills.delete'), content: t('skills.deleteConfirm') });
  if (ok) await removeSkill(id);
};

const filteredSkills = computed(() => {
  const value = query.value.trim().toLowerCase();
  if (!value) return skills.value;
  return skills.value.filter((skill) =>
    [skill.name, skill.id, skill.description ?? '', ...skill.tags].some((item) =>
      item.toLowerCase().includes(value)
    )
  );
});

/** 内置 SKILL 数量，用于概览条 */
const builtinCount = computed(() => skills.value.filter((skill) => skill.source === 'builtin').length);
/** 用户 SKILL 数量，用于概览条 */
const userCount = computed(() => skills.value.filter((skill) => skill.source === 'user').length);

onMounted(load);
</script>

<style scoped lang="less">
.nh-extension-panel {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
}

.nh-extension-empty {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  padding: 32px;
  border: 1px dashed var(--nh-border-subtle);
  border-radius: 14px;
  background:
    radial-gradient(
      ellipse at 50% 32%,
      color-mix(in srgb, var(--nh-color-accent) 7%, transparent),
      transparent 58%
    ),
    color-mix(in srgb, var(--nh-color-bg-elevated) 52%, transparent);
}

.nh-extension-empty :deep(.n-empty__icon) {
  opacity: 0.72;
}

.nh-extension-empty :deep(.n-empty__description) {
  margin-top: 8px;
  color: color-mix(in srgb, var(--nh-color-text-secondary) 72%, transparent);
  font-size: 13px;
}

.nh-extension-panel__header {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--nh-border-subtle);
}

.nh-extension-panel__header p {
  margin: 0;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-extension-panel__actions {
  display: flex;
  flex: none;
  gap: 6px;
}

.nh-extension-panel__search {
  flex: none;
  margin-bottom: 2px;
}

// 概览条：SKILL 总数 + 内置/用户
.nh-extension-summary {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-extension-summary__title {
  font-weight: 600;
}

.nh-extension-summary__spacer {
  flex: 1;
}

.nh-extension-summary__count {
  color: var(--nh-color-text-disabled);
  font-family: var(--nh-font-mono);
  font-size: 10px;
}

.nh-extension-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid var(--nh-border-subtle);
  border-radius: 999px;
  background: var(--nh-surface-elevated);
  color: var(--nh-color-text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.nh-extension-list {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  overflow: auto;
}

.nh-extension-item {
  padding: 12px;
  border: 1px solid var(--nh-border-subtle);
  border-radius: 9px;
  background: var(--nh-surface-elevated);
  transition:
    border-color var(--nh-duration-fast) var(--nh-ease-standard),
    box-shadow var(--nh-duration-fast) var(--nh-ease-standard);
}

.nh-extension-item:hover {
  border-color: color-mix(in srgb, var(--nh-color-accent) 20%, var(--nh-border-subtle));
  box-shadow: var(--nh-shadow-card);
}

.nh-extension-item__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.nh-extension-item__top strong {
  display: block;
  font-size: 13px;
}

.nh-extension-item__id {
  display: block;
  margin-top: 3px;
  color: var(--nh-color-text-secondary);
  font-family: var(--nh-font-mono);
  font-size: 10px;
}

.nh-extension-item__description {
  margin: 8px 0 0;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-extension-item__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.nh-extension-item__top :deep(.n-tag) {
  --n-height: auto;
  --n-padding: 4px 8px;

  border-radius: 1000px;
  font-size: 12px;
  line-height: 1.5;
  letter-spacing: 0.01em;
}

.nh-extension-item__tags :deep(.n-tag) {
  --n-height: auto;
  --n-padding: 2px 8px;

  border-radius: 6px;
  font-size: 10px;
  line-height: 1.5;
  letter-spacing: 0.01em;
}

.nh-extension-item__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
</style>
