/**
 * 常用默认快捷键的单一来源：命令注册表与「设置 → 快捷键」共用，避免展示与实际不一致。
 */

import type { MessageKey } from './i18n';

/** 设置页展示的默认快捷键条目 */
export interface DefaultShortcut {
  /** 命令 id，与命令注册表一致 */
  id: string;
  /** 标题 i18n key */
  titleKey: MessageKey;
  /** 说明 i18n key */
  descKey: MessageKey;
  /** 快捷键声明，如 CmdOrCtrl+K */
  shortcut: string;
}

/** 常用默认快捷键清单 */
export const DEFAULT_SHORTCUTS: DefaultShortcut[] = [
  {
    id: 'command.palette',
    titleKey: 'commands.title',
    descKey: 'settings.shortcutDesc.palette',
    shortcut: 'CmdOrCtrl+K'
  },
  {
    id: 'session.new',
    titleKey: 'app.newSession',
    descKey: 'settings.shortcutDesc.newSession',
    shortcut: 'CmdOrCtrl+N'
  },
  {
    id: 'session.search',
    titleKey: 'search.open',
    descKey: 'settings.shortcutDesc.search',
    shortcut: 'CmdOrCtrl+Shift+F'
  },
  {
    id: 'settings.open',
    titleKey: 'app.settings',
    descKey: 'settings.shortcutDesc.settings',
    shortcut: 'CmdOrCtrl+,'
  },
  {
    id: 'extensions.open',
    titleKey: 'plugins.open',
    descKey: 'settings.shortcutDesc.extensions',
    shortcut: 'CmdOrCtrl+Shift+E'
  },
  {
    id: 'terminal.toggle',
    titleKey: 'terminal.title',
    descKey: 'settings.shortcutDesc.terminal',
    shortcut: 'CmdOrCtrl+J'
  },
  {
    id: 'theme.toggle',
    titleKey: 'commands.toggleTheme',
    descKey: 'settings.shortcutDesc.theme',
    shortcut: 'CmdOrCtrl+Shift+L'
  }
];

/** 按命令 id 读取快捷键声明；id 必须存在于清单中，否则视为编码错误尽早抛出 */
export const shortcutFor = (id: string): string => {
  const entry = DEFAULT_SHORTCUTS.find((item) => item.id === id);
  if (!entry) throw new Error(`未知快捷键 id：${id}`);
  return entry.shortcut;
};
