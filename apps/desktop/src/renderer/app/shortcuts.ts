/**
 * 快捷键匹配：支持 CmdOrCtrl / Cmd / Ctrl / Shift / Alt 与常见按键。
 * 插件仍使用字符串声明快捷键，这里只做统一解释，不注册系统级全局热键。
 */

const KEY_ALIASES: Record<string, string> = {
  esc: 'escape',
  space: ' ',
  return: 'enter',
  comma: ','
};

interface ParsedShortcut {
  key: string;
  meta: boolean;
  ctrl: boolean;
  cmdOrCtrl: boolean;
  shift: boolean;
  alt: boolean;
}

/**
 * 把快捷键字符串拆成键盘事件需要的修饰键与主键。
 */
const parseShortcut = (shortcut: string): ParsedShortcut | undefined => {
  const tokens = shortcut
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean);
  const rawKey = tokens.pop();
  if (!rawKey) return undefined;

  const modifiers = new Set(tokens.map((token) => token.toLowerCase()));
  return {
    key: (KEY_ALIASES[rawKey.toLowerCase()] ?? rawKey).toLowerCase(),
    meta: modifiers.has('cmd') || modifiers.has('command'),
    ctrl: modifiers.has('ctrl') || modifiers.has('control'),
    cmdOrCtrl: modifiers.has('cmdorctrl') || modifiers.has('mod'),
    shift: modifiers.has('shift'),
    alt: modifiers.has('alt') || modifiers.has('option')
  };
};

/**
 * 把 CmdOrCtrl+K 之类的声明拆成平台相关的键帽，便于展示与快速扫读。
 */
export const formatShortcutKeys = (shortcut: string, isMac: boolean): string[] => {
  const tokens = shortcut
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean);
  return tokens.map((token, index) => {
    if (index === tokens.length - 1) return token.length === 1 ? token.toUpperCase() : token;
    if (token === 'CmdOrCtrl' || token === 'Mod') return isMac ? '⌘' : 'Ctrl';
    if (token === 'Cmd' || token === 'Command') return isMac ? '⌘' : 'Ctrl';
    if (token === 'Ctrl' || token === 'Control') return isMac ? '⌃' : 'Ctrl';
    if (token === 'Shift') return isMac ? '⇧' : 'Shift';
    if (token === 'Alt' || token === 'Option') return isMac ? '⌥' : 'Alt';
    return token;
  });
};

/**
 * 取事件主键并归一：字母/数字优先用 event.code，避免 Alt 组合时 event.key 变成符号字符。
 */
export const normalizeEventKey = (event: KeyboardEvent): string => {
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5);
  return KEY_ALIASES[event.key.toLowerCase()] ?? event.key.toLowerCase();
};

/**
 * 判断键盘事件是否与声明快捷键一致；未声明的修饰键必须处于释放状态。
 */
export const matchesShortcut = (event: KeyboardEvent, shortcut: string): boolean => {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return false;
  const key = normalizeEventKey(event);
  if (key !== parsed.key) return false;
  if (event.shiftKey !== parsed.shift) return false;
  if (event.altKey !== parsed.alt) return false;
  if (parsed.cmdOrCtrl) {
    if (!event.metaKey && !event.ctrlKey) return false;
    return true;
  }
  return event.metaKey === parsed.meta && event.ctrlKey === parsed.ctrl;
};
