/**
 * 输入历史：跨会话共享的已发送提示词，供输入区上下键召回。
 * 数据持久化在宿主侧，组件挂载时加载、发送时追加。
 */

import { ref, type Ref } from 'vue';
import {
  MAX_INPUT_HISTORY_ITEM_LENGTH,
  MAX_INPUT_HISTORY_ITEMS,
  type InputHistory
} from '@shared/ipc/contracts';
import { loadInputHistory, saveInputHistory } from './api/input-history.api';

export interface InputHistoryController {
  items: Ref<InputHistory>;
  ensureLoaded: () => Promise<void>;
  push: (text: string) => void;
}

/** 创建输入历史控制器；首次调用 ensureLoaded 时从持久化加载。 */
export const useInputHistory = (): InputHistoryController => {
  const items = ref<InputHistory>([]);
  let loaded = false;

  const ensureLoaded = async (): Promise<void> => {
    if (loaded) return;
    loaded = true;
    try {
      items.value = await loadInputHistory();
    } catch {
      items.value = [];
    }
  };

  const push = (text: string): void => {
    // 单条长度与主进程 schema 对齐，避免整表保存被校验拒绝
    const value = text.trim().slice(0, MAX_INPUT_HISTORY_ITEM_LENGTH);
    if (!value) return;
    if (items.value[items.value.length - 1] === value) return;
    items.value = [...items.value, value].slice(-MAX_INPUT_HISTORY_ITEMS);
    void saveInputHistory(items.value).catch(() => undefined);
  };

  return { items, ensureLoaded, push };
};
