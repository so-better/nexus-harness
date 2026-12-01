/**
 * 会话状态同步：把聊天投影状态回写到侧栏，避免列表状态滞后。
 */

import { watch, type Ref } from 'vue';
import type { SessionStatus } from '@shared/ipc/contracts';
import type { ChatProjection } from '@/modules/chat/types';
import type { useSessionStore } from '@/modules/session/stores/session.store';

const statusMap: Record<string, SessionStatus> = {
  idle: 'idle',
  running: 'running',
  waiting_approval: 'waiting_approval',
  waiting_user: 'waiting_user',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'interrupted',
  interrupted: 'interrupted'
};

/**
 * 监听投影状态并更新当前会话的本地状态。
 * 传入 isLoaded 用于跳过尚未加载事件的会话：切换会话时 target 的投影会先以空事件投影为 idle，
 * 若此时回写会把服务端已有的状态短暂覆盖成空闲；加载完成前不同步，加载后投影状态变化会再触发一次。
 */
export const useSessionStatusSync = (
  sessions: ReturnType<typeof useSessionStore>,
  projection: Ref<ChatProjection>,
  activeId: Ref<string | undefined>,
  isLoaded: Ref<boolean>
): void => {
  watch(
    () => projection.value.status,
    (status) => {
      if (!activeId.value || !isLoaded.value) return;
      sessions.setLocalStatus(activeId.value, statusMap[status] ?? 'idle');
    },
    // immediate 保证区块视图重新挂载时立即按当前投影同步一次侧栏状态
    { immediate: true }
  );
};
