/**
 * 导航入口摘要（内置 + 插件），供快捷键设置等只读场景使用。
 * 只提供 key 与显示名，不涉及图标与选中态管理，避免创建第二份导航状态。
 */

import { computed, type ComputedRef } from 'vue';
import { t } from '@/app/i18n';
import { usePluginRuntimeStore } from '@/plugin-runtime/runtime.store';
import { NAV_ITEMS, pluginNavKey } from './nav-items';

/** 导航入口摘要 */
export interface NavEntrySummary {
  /** 与 useRailNav 一致的 key：内置为 id，插件为 plugin:<pluginId>:<navId> */
  key: string;
  /** 显示名 */
  label: string;
}

/**
 * 组合内置项与插件 navigation 贡献项，返回导航入口摘要列表。
 */
export const useNavEntries = (): ComputedRef<NavEntrySummary[]> => {
  const runtime = usePluginRuntimeStore();
  return computed(() => [
    ...NAV_ITEMS.map((item) => ({ key: item.id, label: t(item.labelKey) })),
    ...runtime.navigationEntries.map((entry) => ({
      key: pluginNavKey(entry.pluginId, entry.id),
      label: entry.title
    }))
  ]);
};
