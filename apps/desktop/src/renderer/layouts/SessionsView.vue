<template>
  <SessionSidebar
    ref="sidebarRef" :sessions="sessionList" :active-id="activeId" :loading="sessions.loading"
    @create="createSession" @select="selectSession" @remove="removeSession" @rename="renameSession"
    @clear-all="clearAllSessions" @open-message="openSearchMessage" @toggle-pin="sessions.togglePinned" />

  <ChatView
    :session="sessions.activeSession" :projection="projection" :running="activeRunning" :roots="roots"
    :providers="providers" :models="models" :mode="activeMode"
    :unattended="activeId ? chat.unattendedFor(activeId) : false"
    :provider-id="providerId" :model-id="modelId"
    :disabled-reason="disabledReason" :focus-message-id="focusMessage?.id" :focus-token="focusMessage?.token"
    :focus-session-id="focusMessage?.sessionId" :exporting="exporting" :workspace-auth="workspaceAuth"
    :ensure-session="ensureSession" @choose-root="emit('choose-root')"
    @remove-root="(rootId) => emit('remove-root', rootId)" @request-root="emit('request-root')"
    @allow-workspace="emit('allow-workspace')" @reject-workspace="emit('reject-workspace')"
    @update-provider="updateProvider" @update-model="updateModel" @update-mode="changeMode"
    @open-models="emit('open-models')" @send="send" @stop="stop" @approve="(id) => chat.decideApproval(id, true)"
    @reject="(id) => chat.decideApproval(id, false)" @answer-user="answerUser" @edit-message="editMessage"
    @regenerate-message="regenerateMessage" @export="(format) => exportActiveSession(format)"
    @update-approval-policy="changeApprovalPolicy" @update-unattended="changeUnattended" />

  <TerminalPanel :session-id="activeId ?? undefined" :shortcut-enabled="!settingsOpen" />
</template>

<script setup lang="ts">
/**
 * 会话区块视图：会话侧栏、对话流与终端面板，负责会话/聊天状态编排。
 * 多根节点与布局栅格对齐（侧栏 / 主区 / 终端各占一列）。
 */

import { computed, defineAsyncComponent, ref } from 'vue';
import { useMessage } from 'naive-ui';
import { storeToRefs } from 'pinia';
import type { ApprovalPolicy, WorkspaceAuthorizationRequest } from '@shared/ipc/contracts';
import { t } from '@/app/i18n';
import { useConfirm } from '@/composables/use-confirm';
import ChatView from '@/modules/chat/views/ChatView.vue';
import { projectEvents } from '@/modules/chat/projection';
import { useChatStore } from '@/modules/chat/stores/chat.store';
import SessionSidebar from '@/modules/session/components/SessionSidebar.vue';
import { useSessionStore } from '@/modules/session/stores/session.store';
import { useMainChatActions } from './use-main-chat-actions';
import { useMainSessionActions } from './use-main-session-actions';
import { useSessionStatusSync } from './use-session-status';

defineProps<{
  /** 设置弹窗是否打开：终端面板据此决定是否响应快捷键 */
  settingsOpen: boolean;
  /** 当前会话的工作区授权请求 */
  workspaceAuth: WorkspaceAuthorizationRequest | null;
}>();

const emit = defineEmits<{
  'choose-root': [];
  'remove-root': [rootId: string];
  'request-root': [];
  'allow-workspace': [];
  'reject-workspace': [];
  'open-models': [];
}>();

const TerminalPanel = defineAsyncComponent(
  () => import('@/modules/terminal/components/TerminalPanel.vue')
);

const sessions = useSessionStore();
const chat = useChatStore();
const message = useMessage();
const { confirm } = useConfirm();
const { sessions: sessionList, activeId } = storeToRefs(sessions);
const { providers, providerId, modelId, models, roots, runningBySession } = storeToRefs(chat);

const sidebarRef = ref<{ openSearch: () => Promise<void> } | null>(null);

const activeRunning = computed(() =>
  activeId.value ? Boolean(runningBySession.value[activeId.value]) : false
);
const activeMode = computed(
  () => sessionList.value.find((session) => session.id === activeId.value)?.mode ?? 'build'
);
const projection = computed(() => {
  const id = activeId.value;
  return projectEvents(id ? (chat.eventsBySession[id] ?? []) : []);
});
// 当前会话是否已有事件：未有时投影会暂时为空，状态同步需跳过以避免闪烁成空闲
const activeLoaded = computed(() => {
  const id = activeId.value;
  return id !== undefined && chat.hasEvents(id);
});
const disabledReason = computed(() => {
  if (!providerId.value) return t('chat.needsProvider');
  if (!modelId.value) return t('chat.needsModel');
  return undefined;
});

useSessionStatusSync(sessions, projection, activeId, activeLoaded);

const {
  exporting,
  focusMessage,
  createSession,
  selectSession,
  openSearchMessage,
  ensureSession,
  removeSession,
  exportActiveSession,
  renameSession,
  clearAllSessions
} = useMainSessionActions();

const {
  send,
  updateProvider,
  updateModel,
  answerUser,
  editMessage,
  regenerateMessage,
  changeMode,
  stop
} = useMainChatActions({ activeRunning, projection });

/**
 * 切换会话审批策略；工作区信任必须有 workspace，始终信任需要二次确认。
 */
const changeApprovalPolicy = async (policy: ApprovalPolicy): Promise<void> => {
  if (!activeId.value) return;
  if (policy === 'workspace' && roots.value.length === 0) {
    message.warning(t('approval.workspaceRequired'));
    return;
  }
  if (policy === 'always') {
    const ok = await confirm({
      title: t('approval.alwaysConfirmTitle'),
      content: t('approval.alwaysConfirm'),
      positiveText: t('approval.enable'),
      negativeText: t('approval.cancel')
    });
    if (!ok || !activeId.value) return;
    const updated = await sessions.updateApprovalPolicy(activeId.value, 'always');
    if (!updated) message.error(sessions.error ?? t('approval.workspaceRequired'));
    return;
  }
  const updated = await sessions.updateApprovalPolicy(activeId.value, policy);
  if (!updated) message.error(sessions.error ?? t('approval.workspaceRequired'));
};

/**
 * 切换无人值守；开启是高影响操作（范围内自动放行、不弹审批与提问），需二次确认。
 */
const changeUnattended = async (value: boolean): Promise<void> => {
  if (!activeId.value) return;
  if (value) {
    const ok = await confirm({
      title: t('chat.unattendedConfirmTitle'),
      content: t('chat.unattendedConfirm'),
      positiveText: t('chat.unattendedEnable'),
      negativeText: t('approval.cancel')
    });
    if (!ok) return;
  }
  chat.setUnattended(activeId.value, value);
};

/** 打开跨会话搜索（由命令面板触发） */
const openSearch = async (): Promise<void> => {
  await sidebarRef.value?.openSearch();
};

defineExpose({ openSearch });
</script>
