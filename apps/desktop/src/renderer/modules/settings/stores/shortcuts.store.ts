/**
 * 快捷键覆盖：加载/保存用户自定义快捷键，并提供「覆盖优先、默认兜底」的有效值解析。
 */

import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { ShortcutOverrides } from '@shared/ipc/contracts';
import { DEFAULT_SHORTCUTS } from '@/app/default-shortcuts';
import {
  getShortcutOverrides,
  onShortcutOverridesChanged,
  setShortcutOverrides
} from '../api/settings.api';

export const useShortcutsStore = defineStore('shortcuts', () => {
  const overrides = ref<ShortcutOverrides>({});
  let unsubscribe: (() => void) | undefined;

  /** 有效快捷键：自定义优先，否则回退该命令的默认值（无则 undefined） */
  const resolve = (id: string): string | undefined =>
    overrides.value[id] ?? DEFAULT_SHORTCUTS.find((entry) => entry.id === id)?.shortcut;

  /** 是否已被用户覆盖 */
  const isOverridden = (id: string): boolean => id in overrides.value;

  /** 读取覆盖设置 */
  const load = async (): Promise<void> => {
    overrides.value = await getShortcutOverrides();
  };

  /** 订阅主进程广播的覆盖变化 */
  const subscribe = (): void => {
    unsubscribe?.();
    unsubscribe = onShortcutOverridesChanged((next) => {
      overrides.value = next;
    });
  };

  // 串行化保存，避免并发写入相互覆盖；变更在执行时基于最新 overrides 计算
  let saveQueue: Promise<void> = Promise.resolve();
  const enqueue = (mutate: (current: ShortcutOverrides) => ShortcutOverrides): Promise<void> => {
    saveQueue = saveQueue
      .catch(() => undefined)
      .then(async () => {
        overrides.value = await setShortcutOverrides(mutate(overrides.value));
      });
    return saveQueue;
  };

  /** 设置某个命令的快捷键 */
  const setShortcut = (id: string, shortcut: string): Promise<void> =>
    enqueue((current) => ({ ...current, [id]: shortcut }));

  /** 重置某个命令为默认 */
  const resetShortcut = (id: string): Promise<void> =>
    enqueue((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });

  /** 恢复全部默认 */
  const resetAll = (): Promise<void> => enqueue(() => ({}));

  /**
   * 找出重复的有效快捷键（用于启动时提示）。
   * extras 传入导航等非 DEFAULT_SHORTCUTS 的项（含其默认键位）。
   */
  const conflictingIds = (
    extras: Array<{ id: string; defaultShortcut: string }> = []
  ): string[] => {
    const seen = new Set<string>();
    const conflicts: string[] = [];
    const check = (id: string, shortcut: string | undefined): void => {
      if (!shortcut) return;
      const value = shortcut.toLowerCase();
      if (seen.has(value)) conflicts.push(id);
      else seen.add(value);
    };
    for (const entry of DEFAULT_SHORTCUTS) check(entry.id, resolve(entry.id));
    for (const extra of extras) check(extra.id, resolve(extra.id) ?? extra.defaultShortcut);
    return conflicts;
  };

  /** 释放订阅 */
  const dispose = (): void => {
    unsubscribe?.();
    unsubscribe = undefined;
  };

  return {
    overrides,
    resolve,
    isOverridden,
    load,
    subscribe,
    setShortcut,
    resetShortcut,
    resetAll,
    conflictingIds,
    dispose
  };
});
