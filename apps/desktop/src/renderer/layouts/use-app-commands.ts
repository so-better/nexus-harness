/**
 * 应用命令：注册内置命令、合并插件命令并处理全局快捷键。
 */
import { computed, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import type { SessionSummary } from '@shared/ipc/contracts';
import type { AppIconName } from '@/components/AppIcon.vue';
import { t } from '@/app/i18n';
import { CommandRegistry, type CommandDefinition } from '@/app/command-registry';
import type { PaletteCommand } from '@/app/commands';
import { shortcutFor } from '@/app/default-shortcuts';
import { matchesShortcut } from '@/app/shortcuts';
import { useShortcutsStore } from '@/modules/settings/stores/shortcuts.store';
import { nexus } from '@/app/nexus-bridge';
import type { usePluginRuntimeStore } from '@/plugin-runtime/runtime.store';
import { NAV_SHORTCUT_LIMIT, type RailNavItem } from './nav-items';

interface AppCommandOptions {
  pluginRuntime: ReturnType<typeof usePluginRuntimeStore>;
  activeRunning: Ref<boolean>;
  sessions: Ref<SessionSummary[]>;
  /** 当前导航项（内置 + 插件），用于生成 Cmd/Ctrl+数字 快捷键 */
  navItems: Ref<RailNavItem[]>;
  /** 打开指定导航项 */
  openNav: (key: string) => void;
  openSession: (id: string) => void;
  createSession: () => Promise<void>;
  openSearch: () => void | Promise<void>;
  openSettings: () => void;
  openExtensions: () => void;
  openKnowledge: () => void;
  openMemory: () => void;
  openModels: () => void;
  toggleTerminal: () => void;
  /** 终端是否可用（仅会话页）；不可用时禁用命令与快捷键 */
  terminalAvailable: () => boolean;
  openChangelog: () => void;
  toggleTheme: () => void;
  checkUpdate: () => void | Promise<void>;
  stop: () => Promise<void>;
  showError: (message: string) => void;
}

const resolveTitle = (command: CommandDefinition): string =>
  typeof command.title === 'function' ? command.title() : command.title;

/**
 * 创建命令面板状态、命令列表与窗口级快捷键监听。
 */
export const useAppCommands = (options: AppCommandOptions) => {
  const commandPaletteOpen = ref(false);
  const shortcuts = useShortcutsStore();
  const registry = new CommandRegistry();
  const recentCommands = new Map<string, number>();
  const dynamicCommands = ref<PaletteCommand[]>([]);
  const dynamicRuns = new Map<string, () => void | Promise<void>>();

  const openCommandPalette = async (): Promise<void> => {
    commandPaletteOpen.value = true;
    try {
      const picks = await options.pluginRuntime.collectQuickPicks();
      dynamicRuns.clear();
      dynamicCommands.value = picks.map((pick) => {
        dynamicRuns.set(pick.id, pick.run);
        return {
          id: pick.id,
          title: pick.title,
          source: pick.source,
          icon: 'spark' as const
        };
      });
    } catch (error) {
      dynamicCommands.value = [];
      console.error('收集插件快速选择失败', error);
    }
  };

  const toggleCommandPalette = (): void => {
    if (commandPaletteOpen.value) {
      commandPaletteOpen.value = false;
      return;
    }
    openCommandPalette().catch((error: unknown) => {
      console.error('打开命令面板失败', error);
    });
  };

  const executeCommand = async (id: string): Promise<void> => {
    // 原生菜单 accelerator 与 renderer 快捷键可能同时到达，抑制同一命令的重复触发
    const now = Date.now();
    if ((recentCommands.get(id) ?? 0) + 150 > now) return;
    recentCommands.set(id, now);
    try {
      if (id === 'command.palette') {
        toggleCommandPalette();
        return;
      }
      if (id.startsWith('session.open:')) {
        options.openSession(id.slice('session.open:'.length));
        return;
      }
      if (id.startsWith('nav:')) {
        options.openNav(id.slice('nav:'.length));
        return;
      }
      if (id.startsWith('plugin:')) {
        const commandId = id.slice('plugin:'.length);
        await options.pluginRuntime.activateForCommand(commandId);
        const command = options.pluginRuntime.commands.get(commandId);
        await command?.handler();
        return;
      }
      const dynamic = dynamicRuns.get(id);
      if (dynamic) {
        await dynamic();
        return;
      }
      await registry.execute(id);
    } catch (reason) {
      options.showError(reason instanceof Error ? reason.message : t('commands.failed'));
    }
  };

  const builtInCommands: CommandDefinition[] = [
    {
      id: 'session.new',
      title: () => t('app.newSession'),
      shortcut: shortcutFor('session.new'),
      handler: options.createSession
    },
    {
      id: 'session.search',
      title: () => t('search.open'),
      shortcut: shortcutFor('session.search'),
      handler: options.openSearch
    },
    {
      id: 'settings.open',
      title: () => t('app.settings'),
      shortcut: shortcutFor('settings.open'),
      handler: options.openSettings
    },
    {
      id: 'extensions.open',
      title: () => t('plugins.open'),
      shortcut: shortcutFor('extensions.open'),
      handler: options.openExtensions
    },
    {
      id: 'knowledge.open',
      title: () => t('knowledge.open'),
      handler: options.openKnowledge
    },
    {
      id: 'memory.open',
      title: () => t('memory.open'),
      handler: options.openMemory
    },
    {
      id: 'models.open',
      title: () => t('models.open'),
      handler: options.openModels
    },
    {
      id: 'terminal.toggle',
      title: () => t('terminal.title'),
      shortcut: shortcutFor('terminal.toggle'),
      handler: options.toggleTerminal,
      isEnabled: () => options.terminalAvailable()
    },
    {
      id: 'changelog.open',
      title: () => t('changelog.open'),
      handler: options.openChangelog
    },
    {
      id: 'update.check',
      title: () => t('commands.checkUpdate'),
      handler: options.checkUpdate
    },
    {
      id: 'theme.toggle',
      title: () => t('commands.toggleTheme'),
      shortcut: shortcutFor('theme.toggle'),
      handler: options.toggleTheme
    },
    {
      id: 'session.stop',
      title: () => t('app.stop'),
      handler: options.stop,
      isEnabled: () => options.activeRunning.value
    }
  ];

  const commandIcons: Record<string, AppIconName> = {
    'session.new': 'plus',
    'session.search': 'search',
    'settings.open': 'settings',
    'extensions.open': 'plug',
    'knowledge.open': 'database',
    'memory.open': 'brain',
    'models.open': 'sliders',
    'terminal.toggle': 'terminal',
    'changelog.open': 'history',
    'update.check': 'download',
    'theme.toggle': 'sun',
    'session.stop': 'stop'
  };

  for (const command of builtInCommands) registry.register(command);

  const paletteCommands = computed<PaletteCommand[]>(() => {
    return [
      ...registry
        .list()
        .filter((command) => (command.isEnabled ? command.isEnabled() : true))
        .map((command) => {
          // 有效快捷键：用户覆盖优先，否则用命令声明的默认值
          const shortcut = shortcuts.resolve(command.id) ?? command.shortcut;
          return {
            id: command.id,
            title: resolveTitle(command),
            ...(shortcut ? { shortcut } : {}),
            source: t('commands.builtin'),
            ...(commandIcons[command.id] ? { icon: commandIcons[command.id] } : {})
          };
        }),
      // 导航入口快捷键：默认 Cmd/Ctrl+1..9，可通过快捷键设置覆盖
      ...options.navItems.value.slice(0, NAV_SHORTCUT_LIMIT).map((item, index) => ({
        id: `nav:${item.key}`,
        title: item.label,
        shortcut: shortcuts.resolve(`nav:${item.key}`) ?? `CmdOrCtrl+${index + 1}`,
        source: t('nav.label')
      })),
      ...options.sessions.value.slice(0, 8).map((session) => ({
        id: `session.open:${session.id}`,
        title: session.title,
        source: t('commands.sessions'),
        icon: 'message' as const
      })),
      ...options.pluginRuntime.availableCommands.map((command) => ({
        id: `plugin:${command.id}`,
        title: command.title,
        ...(command.shortcut ? { shortcut: command.shortcut } : {}),
        source: t('commands.plugin'),
        icon: 'plug' as const
      })),
      ...dynamicCommands.value
    ];
  });

  const onGlobalKeydown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT') &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      return;
    }
    // 终端内 Cmd+K / Ctrl+L 保留给清屏，避免与命令面板快捷键冲突
    if (target?.closest('.nh-terminal-panel')) {
      const terminalKey = event.key.toLowerCase();
      if (terminalKey === 'k') return;
      if (terminalKey === 'l' && event.ctrlKey && !event.metaKey) return;
    }
    if (matchesShortcut(event, 'CmdOrCtrl+K')) {
      event.preventDefault();
      toggleCommandPalette();
      return;
    }
    const command = paletteCommands.value.find(
      (item) => item.shortcut && matchesShortcut(event, item.shortcut)
    );
    if (!command) return;
    event.preventDefault();
    executeCommand(command.id).catch((error: unknown) => {
      console.error('执行命令失败', error);
    });
  };

  let unsubscribeMenu: (() => void) | undefined;
  onMounted(() => {
    window.addEventListener('keydown', onGlobalKeydown);
    unsubscribeMenu = nexus.app.onMenuCommand((id) => {
      executeCommand(id).catch((error: unknown) => {
        console.error('执行菜单命令失败', error);
      });
    });
  });
  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onGlobalKeydown);
    unsubscribeMenu?.();
    unsubscribeMenu = undefined;
    registry.clear();
  });

  return {
    commandPaletteOpen,
    paletteCommands,
    toggleCommandPalette,
    executeCommand
  };
};
