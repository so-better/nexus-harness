<template>
  <div
    class="nh-layout"
    :class="{ 'nh-layout--skin': Boolean(pluginRuntime.activeSkinMount) }"
    :style="{ '--nh-rail-w': railWidth }"
  >
    <PluginSkinLayer />
    <AppTitleBar :title="activeNavLabel" :platform="platform" />
    <div class="nh-layout__body" :class="{ 'nh-layout__body--main': isMainSection }">
      <NavRail
        :collapsed="railCollapsed"
        :items="railNavItems"
        :active-key="activeSection"
        @select="selectSection"
        @toggle="railCollapsed = !railCollapsed"
      />
      <SessionsView
        v-if="!isMainSection"
        ref="sessionsViewRef"
        :settings-open="settingsOpen"
        :workspace-auth="workspaceAuthRequest"
        @choose-root="chooseRoot"
        @remove-root="removeRoot"
        @request-root="authorizeRootAndRetry"
        @allow-workspace="allowWorkspace"
        @reject-workspace="rejectWorkspace"
        @open-models="openModelsPage"
      />
      <div v-else class="nh-layout__plugin">
        <PluginViewHost v-if="isPluginSection" :view="pluginRuntime.mainView" />
        <ModelConfigPage
          v-else-if="activeSection === MODELS_NAV_ID"
          @changed="chat.refreshProviders"
        />
        <KnowledgePage v-else-if="activeSection === KNOWLEDGE_NAV_ID" />
        <ExtensionsPage v-else-if="activeSection === EXTENSIONS_NAV_ID" />
        <MemoryPage v-else-if="activeSection === MEMORY_NAV_ID" />
      </div>
    </div>

    <AppStatusbar
      :theme-source="themeSource"
      :version="version"
      :terminal-open="terminal.open"
      :show-terminal="showTerminal"
      :session-id="activeId ?? undefined"
      @toggle-terminal="toggleTerminal"
      @update-theme="setTheme"
      @open-settings="settingsOpen = true"
      @open-changelog="changelogOpen = true"
    />

    <PluginViewModal />
    <ChangelogModal :show="changelogOpen" @update:show="changelogOpen = $event" />
    <CommandPalette
      v-model:show="commandPaletteOpen"
      :commands="paletteCommands"
      @select="executeCommand"
    />

    <SettingsModal
      :show="settingsOpen"
      :version="version"
      :busy="runningCount > 0"
      @update:show="settingsOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 主布局容器：协调会话、聊天状态、Provider、设置与临时工作目录。
 */

import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { storeToRefs } from 'pinia';
import type { ProviderPublic, SessionSummary } from '@shared/ipc/contracts';
import { setLocale, t } from '@/app/i18n';
import { effectiveTheme } from '@/app/theme';
import {
  onWorkspaceAuthorization,
  onWorkspaceAuthorizationSettled
} from '@/modules/chat/api/workspace.api';
import { useChatStore } from '@/modules/chat/stores/chat.store';
import {
  consumePendingSession,
  onSessionActivate,
  onSessionRootsChanged,
  subscribeSessionChanges
} from '@/modules/session/api/session.api';
import { useSessionStore } from '@/modules/session/stores/session.store';
import { getLanguage, onGeneralSettingsChanged } from '@/modules/settings/api/settings.api';
import { useShortcutsStore } from '@/modules/settings/stores/shortcuts.store';
import SettingsModal from '@/modules/settings/views/SettingsModal.vue';
import { useTerminalStore } from '@/modules/terminal/stores/terminal.store';
import ChangelogModal from '@/components/ChangelogModal.vue';
import CommandPalette from '@/components/CommandPalette.vue';
import PluginSkinLayer from '@/plugin-runtime/components/PluginSkinLayer.vue';
import PluginViewModal from '@/plugin-runtime/components/PluginViewModal.vue';
import PluginViewHost from '@/plugin-runtime/components/PluginViewHost.vue';
import { setAppMessageApi } from '@/app/app-message';
import { settleStartup, startupSettled } from '@/app/startup-gate';
import { useUpdateCheck } from '@/composables/use-update-check';
import { usePluginRuntimeStore } from '@/plugin-runtime/runtime.store';
import AppStatusbar from './AppStatusbar.vue';
import AppTitleBar from './AppTitleBar.vue';
import NavRail from './NavRail.vue';
import SessionsView from './SessionsView.vue';
import {
  EXTENSIONS_NAV_ID,
  KNOWLEDGE_NAV_ID,
  MEMORY_NAV_ID,
  MODELS_NAV_ID,
  NAV_SHORTCUT_LIMIT,
  SESSIONS_NAV_ID
} from './nav-items';
import { useRailNav } from './use-rail-nav';
import { useAppMeta } from './use-app-meta';
import { useAppCommands } from './use-app-commands';
import { useMainSessionActions } from './use-main-session-actions';
import { useWorkspaceAuthorization } from './use-workspace-authorization';

const sessions = useSessionStore();
const chat = useChatStore();
const terminal = useTerminalStore();
const pluginRuntime = usePluginRuntimeStore();
const shortcuts = useShortcutsStore();
const changelogOpen = ref(false);
const sessionsViewRef = ref<InstanceType<typeof SessionsView> | null>(null);
const ModelConfigPage = defineAsyncComponent(
  () => import('@/modules/settings/views/ModelConfigPage.vue')
);
const KnowledgePage = defineAsyncComponent(
  () => import('@/modules/knowledge/views/KnowledgePage.vue')
);
const ExtensionsPage = defineAsyncComponent(
  () => import('@/plugin-runtime/components/ExtensionsPage.vue')
);
const MemoryPage = defineAsyncComponent(
  () => import('@/modules/memory/views/MemoryPage.vue')
);
const message = useMessage();
setAppMessageApi(message);
const updateCheck = useUpdateCheck();
const { sessions: sessionList, activeId } = storeToRefs(sessions);
const { providers, models, runningBySession } = storeToRefs(chat);

const { version, platform, settingsOpen, themeSource, load: loadAppMeta, setTheme } = useAppMeta();

const railCollapsed = ref(false);
// 收起时仅显示图标的窄栏，展开时容纳图标 + 名称
const railWidth = computed(() => (railCollapsed.value ? '80px' : '176px'));

// 导航栏项（内置 + 插件）与当前区块；标题栏副标题随之显示菜单名称
const {
  items: railNavItems,
  activeKey: activeSection,
  activeLabel: activeNavLabel,
  isPluginSection,
  select: selectSection
} = useRailNav();

// 非会话区块（模型配置 / 知识库 / 扩展 / 记忆 / 插件）在主区整页展示，隐藏会话侧栏与对话区
const isMainSection = computed(() => activeSection.value !== SESSIONS_NAV_ID);
// 终端面板仅存在于会话页：非会话页隐藏入口，并让快捷键与菜单命令一并失效
const showTerminal = computed(() => activeSection.value === SESSIONS_NAV_ID);
const toggleTerminal = (): void => {
  if (!showTerminal.value) return;
  terminal.togglePanel();
};
const openModelsPage = (): void => selectSection(MODELS_NAV_ID);
const openKnowledgePage = (): void => selectSection(KNOWLEDGE_NAV_ID);
const openExtensionsPage = (): void => selectSection(EXTENSIONS_NAV_ID);
const openMemoryPage = (): void => selectSection(MEMORY_NAV_ID);

watch(
  () => Boolean(pluginRuntime.activeSkinMount),
  (active) => {
    if (active) document.documentElement.dataset.skin = 'active';
    else delete document.documentElement.dataset.skin;
  },
  { immediate: true }
);
// 命令面板与启动流程需要的会话动作：复用会话动作组合子，避免与 SessionsView 逻辑漂移
const { createSession: baseCreateSession, ensureSession } = useMainSessionActions();
// 视图尚未挂载时置位，等 SessionsView 就绪后补触发一次跨会话搜索
let pendingSearch = false;

const createSession = async (): Promise<void> => {
  selectSection(SESSIONS_NAV_ID);
  await baseCreateSession();
};

const openSession = (id: string): void => {
  selectSection(SESSIONS_NAV_ID);
  sessions.select(id);
};

const openSearch = async (): Promise<void> => {
  selectSection(SESSIONS_NAV_ID);
  if (sessionsViewRef.value) {
    await sessionsViewRef.value.openSearch();
    return;
  }
  pendingSearch = true;
};

// 与 SessionsView 同源：停止直接调用 chat store
const stop = async (): Promise<void> => {
  if (activeId.value) await chat.stop(activeId.value);
};

watch(sessionsViewRef, (view) => {
  if (view && pendingSearch) {
    pendingSearch = false;
    view.openSearch().catch(() => undefined);
  }
});

let unsubscribeSessionChanges: (() => void) | undefined;
let unsubscribeSessionActivate: (() => void) | undefined;
let unsubscribeSessionRoots: (() => void) | undefined;
let unsubscribeWorkspaceAuth: (() => void) | undefined;
let unsubscribeWorkspaceSettled: (() => void) | undefined;
let unsubscribeGeneralSettings: (() => void) | undefined;
// 启动后延迟自动检查更新的定时器
let autoUpdateTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * 启动动画结束后延迟做一次自动更新检查，避免更新弹窗与启动动画叠层。
 */
const scheduleAutoUpdateCheck = (): void => {
  if (autoUpdateTimer) return;
  autoUpdateTimer = setTimeout(() => {
    updateCheck.maybeAutoCheck().catch(() => undefined);
  }, 5000);
};

// 等启动动画结束（无动画时立即满足）再计时
const stopStartupGate = watch(
  startupSettled,
  (done) => {
    if (done) scheduleAutoUpdateCheck();
  },
  { immediate: true }
);
// 兜底：仅在确实没有启动动画在展示时置位，避免截断可能超过 20s 的长动画
const startupGateFallback = setTimeout(() => {
  if (!startupSettled.value && !pluginRuntime.activeStartupMount) settleStartup();
}, 20_000);

const runningCount = computed(() => Object.values(runningBySession.value).filter(Boolean).length);
const activeRunning = computed(() =>
  activeId.value ? Boolean(runningBySession.value[activeId.value]) : false
);

const {
  workspaceAuthRequests,
  workspaceAuthRequest,
  authorizeRootAndRetry,
  chooseRoot,
  removeRoot,
  allowWorkspace,
  rejectWorkspace,
  clearWorkspaceRequest
} = useWorkspaceAuthorization();

watch(activeId, (id) => pluginRuntime.setActiveSession(id), { immediate: true });

/**
 * 切换会话时读取历史，并优先使用会话保存的 Provider。
 */
watch(
  activeId,
  async (id) => {
    if (!id) return;
    await chat.loadRoots(id);
    await chat.loadHistory(id);
    const sessionProvider = sessionList.value.find(
      (session: SessionSummary) => session.id === id
    )?.providerId;
    if (
      sessionProvider &&
      providers.value.some((provider: ProviderPublic) => provider.id === sessionProvider)
    ) {
      chat.setProvider(sessionProvider);
      const sessionModel = sessionList.value.find((session) => session.id === id)?.modelId;
      if (sessionModel && models.value.some((model) => model.id === sessionModel)) {
        chat.setModel(sessionModel);
      }
    }
  },
  { immediate: true }
);

const { commandPaletteOpen, paletteCommands, executeCommand } = useAppCommands({
  pluginRuntime,
  activeRunning,
  sessions: sessionList,
  navItems: railNavItems,
  openNav: selectSection,
  openSession,
  createSession,
  openSearch,
  openSettings: () => {
    settingsOpen.value = true;
  },
  openExtensions: openExtensionsPage,
  openKnowledge: openKnowledgePage,
  openMemory: openMemoryPage,
  openModels: openModelsPage,
  toggleTerminal,
  terminalAvailable: () => showTerminal.value,
  openChangelog: () => {
    changelogOpen.value = true;
  },
  checkUpdate: () => updateCheck.checkManually(),
  toggleTheme: () => {
    setTheme(effectiveTheme.value === 'dark' ? 'light' : 'dark').catch((error: unknown) => {
      console.error('切换主题失败', error);
    });
  },
  stop,
  showError: (text) => message.error(text)
});

onMounted(async () => {
  terminal.init();
  shortcuts
    .load()
    .then(() => {
      const navShortcutEntries = railNavItems.value
        .slice(0, NAV_SHORTCUT_LIMIT)
        .map((item, index) => ({
          id: `nav:${item.key}`,
          defaultShortcut: `CmdOrCtrl+${index + 1}`
        }));
      const conflicts = shortcuts.conflictingIds(navShortcutEntries);
      if (conflicts.length) {
        message.warning(t('settings.shortcutConflictOnLoad', { count: conflicts.length }));
      }
    })
    .catch((error: unknown) => console.error('读取快捷键设置失败', error));
  shortcuts.subscribe();
  await pluginRuntime.init();
  unsubscribeSessionChanges = subscribeSessionChanges((session) => sessions.applyUpdate(session));
  unsubscribeSessionActivate = onSessionActivate((sessionId) => sessions.select(sessionId));
  unsubscribeSessionRoots = onSessionRootsChanged((sessionId) => {
    if (sessionId === activeId.value) chat.loadRoots(sessionId).catch(() => undefined);
  });
  unsubscribeWorkspaceAuth = onWorkspaceAuthorization((request) => {
    workspaceAuthRequests.value = {
      ...workspaceAuthRequests.value,
      [request.sessionId]: request
    };
    if (
      request.sessionId !== activeId.value &&
      sessionList.value.some((session) => session.id === request.sessionId)
    ) {
      sessions.select(request.sessionId);
    }
  });
  unsubscribeGeneralSettings = onGeneralSettingsChanged((state) => {
    setLocale(state.language);
  });
  unsubscribeWorkspaceSettled = onWorkspaceAuthorizationSettled((settled) => {
    const entry = Object.entries(workspaceAuthRequests.value).find(
      ([, request]) => request.requestId === settled.requestId
    );
    if (entry) clearWorkspaceRequest(entry[0]);
  });
  try {
    setLocale(await getLanguage());
  } catch {
    // 语言读取失败时保持默认中文
  }
  await chat.initialize();
  await sessions.load();
  const pendingSession = await consumePendingSession();
  if (pendingSession) sessions.select(pendingSession);
  await ensureSession();
  await loadAppMeta();
});

onBeforeUnmount(() => {
  unsubscribeSessionChanges?.();
  unsubscribeSessionChanges = undefined;
  unsubscribeSessionActivate?.();
  unsubscribeSessionActivate = undefined;
  unsubscribeSessionRoots?.();
  unsubscribeSessionRoots = undefined;
  unsubscribeWorkspaceAuth?.();
  unsubscribeWorkspaceAuth = undefined;
  unsubscribeWorkspaceSettled?.();
  unsubscribeWorkspaceSettled = undefined;
  unsubscribeGeneralSettings?.();
  unsubscribeGeneralSettings = undefined;
  stopStartupGate();
  clearTimeout(startupGateFallback);
  if (autoUpdateTimer) clearTimeout(autoUpdateTimer);
  delete document.documentElement.dataset.skin;
  shortcuts.dispose();
  setAppMessageApi(undefined);
  chat.dispose();
  pluginRuntime.dispose().catch(() => undefined);
});
</script>

<style scoped lang="less">
.nh-layout.nh-layout--skin {
  background: transparent;
}

.nh-layout--skin :deep(.nh-composer) {
  background: transparent;
}

.nh-layout--skin :deep(.nh-composer .n-input),
.nh-layout--skin :deep(.nh-composer .n-input:hover),
.nh-layout--skin :deep(.nh-composer .n-input.n-input--focus),
.nh-layout--skin :deep(.nh-composer .n-input.n-input--stateful) {
  background-color: transparent;
}

.nh-layout__body,
.nh-layout :deep(.nh-statusbar) {
  position: relative;
  z-index: var(--nh-z-content);
}

.nh-layout :deep(.nh-titlebar) {
  position: relative;
  z-index: var(--nh-z-chrome);
}

.nh-layout {
  display: grid;
  height: 100%;
  overflow: hidden;
  grid-template-rows: 44px minmax(0, 1fr) 44px;
  background: var(--nh-color-bg-base);
  transition: --nh-rail-w var(--nh-duration-base) var(--nh-ease-standard);
}

@media (prefers-reduced-motion: reduce) {
  .nh-layout {
    transition: none;
  }
}

.nh-layout__body {
  display: grid;
  min-height: 0;
  overflow: hidden;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: var(--nh-rail-w, 176px) var(--nh-sidebar-w, 248px) minmax(0, 1fr) auto;
}

@media (width <= 1024px) {
  .nh-layout__body {
    grid-template-columns:
      var(--nh-rail-w, 176px) var(--nh-sidebar-w-narrow, 232px) minmax(0, 1fr)
      auto;
  }
}

// 主区整页区块（知识库 / 扩展 / 插件）：隐藏会话侧栏与对话区，由主区整页渲染
.nh-layout__body--main {
  grid-template-columns: var(--nh-rail-w, 176px) minmax(0, 1fr);
}

.nh-layout__plugin {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  // 与对话区等内容面一致地使用语义 surface，皮肤激活时同样是半透明，避免插件整页直接透出皮肤
  background: var(--nh-surface-base);
}
</style>
