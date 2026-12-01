<template>
  <div class="nh-extensions-page">
    <div class="nh-extensions-page__inner">
      <NTabs default-value="plugins" type="line">
        <NTabPane name="plugins" :tab="t('plugins.tab')">
          <div class="nh-extensions__pane">
            <div class="nh-extensions__header">
              <p>{{ t('plugins.hint') }}</p>
              <div class="nh-extensions__header-actions">
                <NButton type="primary" :loading="importing" @click="importPlugin">
                  <template #icon><AppIcon name="upload" :size="14" /></template>
                  {{ t('plugins.import') }}
                </NButton>
                <NButton type="primary" secondary :loading="reloading" @click="reloadPlugins">
                  <template #icon><AppIcon name="refresh" :size="14" /></template>
                  {{ t('plugins.reload') }}
                </NButton>
                <NButton secondary @click="openFolder('plugins')">
                  <template #icon><AppIcon name="folder" :size="14" /></template>
                  {{ t('plugins.openDirectory') }}
                </NButton>
              </div>
            </div>
            <NInput
              v-model:value="pluginQuery"
              class="nh-extensions__search"
              clearable
              :placeholder="t('plugins.searchPlaceholder')"
            >
              <template #prefix>
                <AppIcon name="search" :size="14" />
              </template>
            </NInput>
            <div v-if="runtime.plugins.length" class="nh-extensions__summary">
              <span class="nh-extensions__summary-title">{{ t('plugins.tab') }}</span>
              <span class="nh-extensions__count">{{ runtime.plugins.length }}</span>
              <span class="nh-extensions__summary-spacer" />
              <span class="nh-extensions__chip">
                {{ builtinCount }} {{ t('plugins.builtin') }}
              </span>
              <span class="nh-extensions__chip">
                {{ userCount }} {{ t('plugins.user') }}
              </span>
            </div>
            <NEmpty
              v-if="!runtime.plugins.length"
              class="nh-extensions__empty"
              :description="t('plugins.empty')"
            >
              <template #icon><AppIcon name="plug" :size="34" /></template>
              <template #extra>
                <NButton type="primary" :loading="importing" @click="importPlugin">
                  <template #icon><AppIcon name="upload" :size="14" /></template>
                  {{ t('plugins.import') }}
                </NButton>
              </template>
            </NEmpty>
            <NEmpty
              v-else-if="!filteredPlugins.length"
              class="nh-extensions__empty"
              :description="t('plugins.searchEmpty')"
            >
              <template #icon><AppIcon name="search" :size="34" /></template>
            </NEmpty>
            <div v-else class="nh-extensions__list">
              <PluginCard
                v-for="plugin in filteredPlugins"
                :key="plugin.id"
                :plugin="plugin"
                :busy="busyId === plugin.id"
                @toggle="toggle"
                @remove="remove"
              />
            </div>

            <PluginExtras :commands="commandList" />
          </div>
        </NTabPane>
        <NTabPane name="skills" :tab="t('skills.tab')">
          <ExtensionsSkillsPanel />
        </NTabPane>
        <NTabPane name="mcp" :tab="t('mcp.tab')">
          <ExtensionsMcpPanel />
        </NTabPane>
      </NTabs>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 扩展管理整页：插件列表、权限、错误、启停与重载，以及 Skill 与 MCP 面板。
 */

import { computed, onMounted, ref } from 'vue';
import { NButton, NEmpty, NInput, NTabPane, NTabs, useMessage } from 'naive-ui';
import type { OpenDataLocation } from '@shared/ipc/contracts';
import { openDataLocation } from '@/app/data-location.api';
import AppIcon from '@/components/AppIcon.vue';
import { t } from '@/app/i18n';
import { usePluginRuntimeStore, type PluginCommand } from '../runtime.store';
import PluginCard from './PluginCard.vue';
import PluginExtras from './PluginExtras.vue';
import ExtensionsSkillsPanel from './ExtensionsSkillsPanel.vue';
import ExtensionsMcpPanel from './ExtensionsMcpPanel.vue';

const runtime = usePluginRuntimeStore();
const message = useMessage();
const busyId = ref<string>();
const importing = ref(false);
const reloading = ref(false);
const pluginQuery = ref('');

onMounted(() => {
  runtime.activateForExtensions().catch(() => undefined);
});

const commandList = computed<PluginCommand[]>(() => [...runtime.commands.values()]);
const filteredPlugins = computed(() => {
  const query = pluginQuery.value.trim().toLowerCase();
  if (!query) return runtime.plugins;
  return runtime.plugins.filter((plugin) =>
    [plugin.name, plugin.id, plugin.description ?? ''].some((value) =>
      value.toLowerCase().includes(query)
    )
  );
});

/** 内置插件数量，用于概览条 */
const builtinCount = computed(
  () => runtime.plugins.filter((plugin) => plugin.source === 'builtin').length
);
/** 用户插件数量，用于概览条 */
const userCount = computed(
  () => runtime.plugins.filter((plugin) => plugin.source === 'user').length
);

const openFolder = async (target: OpenDataLocation): Promise<void> => {
  try {
    await openDataLocation(target);
  } catch (reason) {
    message.error(reason instanceof Error ? reason.message : t('extensions.openFailed'));
  }
};

const reloadPlugins = async (): Promise<void> => {
  reloading.value = true;
  try {
    await runtime.reload();
  } finally {
    reloading.value = false;
  }
};

const importPlugin = async (): Promise<void> => {
  importing.value = true;
  try {
    const imported = await runtime.importFromDirectory();
    if (!imported) return;
    if (runtime.error) {
      message.error(runtime.error);
    } else {
      message.success(t('plugins.imported'));
    }
  } finally {
    importing.value = false;
  }
};

const toggle = async (id: string, enabled: boolean): Promise<void> => {
  busyId.value = id;
  try {
    await runtime.setEnabled(id, enabled);
  } finally {
    busyId.value = undefined;
  }
};

/**
 * 卸载用户插件；内置插件由应用管理，不显示该操作。
 */
const remove = async (id: string): Promise<void> => {
  busyId.value = id;
  try {
    await runtime.uninstall(id);
    message.success(t('plugins.uninstalled'));
  } catch {
    message.error(t('plugins.uninstallFailed'));
  } finally {
    busyId.value = undefined;
  }
};
</script>

<style scoped lang="less">
.nh-extensions-page {
  height: 100%;
  overflow: hidden;
}

// 整页纵向 flex：Tab 栏与各面板头部固定，列表区域滚动
.nh-extensions-page__inner {
  display: flex;
  width: min(1200px, 100%);
  height: 100%;
  min-height: 0;
  flex-direction: column;
  margin: 0 auto;
  padding: 24px;
}

.nh-extensions-page__inner :deep(.n-tabs) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

.nh-extensions-page__inner :deep(.n-tabs-nav) {
  flex: none;
}

.nh-extensions-page__inner :deep(.n-tabs-pane-wrapper) {
  min-height: 0;
  flex: 1 1 auto;
}

// Tab 面板本身作为纵向 flex 容器，让各面板（插件/Skill/MCP）的列表获得确定高度从而可滚动
.nh-extensions-page__inner :deep(.n-tab-pane) {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
}

.nh-extensions__pane {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}

.nh-extensions__header {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--nh-border-subtle);
}

.nh-extensions__search {
  flex: none;
  margin-bottom: 10px;
}

// 概览条：插件总数 + 内置/用户
.nh-extensions__summary {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-extensions__summary-title {
  font-weight: 600;
}

.nh-extensions__summary-spacer {
  flex: 1;
}

.nh-extensions__count {
  color: var(--nh-color-text-disabled);
  font-family: var(--nh-font-mono);
  font-size: 10px;
}

.nh-extensions__chip {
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

.nh-extensions__empty {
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

.nh-extensions__empty :deep(.n-empty__icon) {
  opacity: 0.72;
}

.nh-extensions__empty :deep(.n-empty__description) {
  margin-top: 8px;
  color: color-mix(in srgb, var(--nh-color-text-secondary) 72%, transparent);
  font-size: 13px;
}

.nh-extensions__header-actions {
  display: flex;
  flex: none;
  gap: 6px;
}

.nh-extensions__header p {
  margin: 0;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-extensions__list {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  overflow: auto;
}
</style>
