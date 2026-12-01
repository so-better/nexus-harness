<template>
  <div class="nh-shortcuts">
    <p class="nh-shortcuts__hint">{{ t('settings.shortcutsHint') }}</p>
    <div class="nh-shortcuts__list">
      <div v-for="entry in entries" :key="entry.id" class="nh-shortcuts__row">
        <div class="nh-shortcuts__copy">
          <div class="nh-shortcuts__copy-head">
            <strong>{{ entry.title }}</strong>
            <span v-if="shortcuts.isOverridden(entry.id)" class="nh-shortcuts__modified">
              {{ t('settings.shortcutModified') }}
            </span>
          </div>
          <span class="nh-shortcuts__desc">{{ entry.desc }}</span>
        </div>
        <div class="nh-shortcuts__actions">
          <button
            type="button"
            class="nh-shortcuts__field"
            :class="{
              'is-recording': recordingId === entry.id,
              'is-error': recordingId === entry.id && Boolean(recordError)
            }"
            :data-shortcut-id="entry.id"
            :disabled="savingId === entry.id"
            :title="
              recordingId === entry.id
                ? t('settings.shortcutRecordCancel')
                : t('settings.shortcutEdit')
            "
            @click="toggleRecord(entry.id)"
          >
            <span v-if="recordingId === entry.id" class="nh-shortcuts__field-text">
              {{
                savingId === entry.id ? t('settings.shortcutSaving') : t('settings.shortcutRecording')
              }}
            </span>
            <template v-else>
              <kbd
                v-for="(key, index) in shortcutKeys(resolveEntry(entry))"
                :key="index"
                class="nh-shortcuts__key"
              >
                {{ key }}
              </kbd>
            </template>
          </button>
          <NButton
            text
            size="small"
            :disabled="recordingId === entry.id || savingId === entry.id || !shortcuts.isOverridden(entry.id)"
            @click="reset(entry.id)"
          >
            {{ t('settings.shortcutReset') }}
          </NButton>
        </div>
      </div>
    </div>
    <p
      v-if="recordingId || recordError"
      class="nh-shortcuts__tip"
      :class="{ 'is-error': Boolean(recordError) }"
    >
      {{ recordError || t('settings.shortcutRecordTip') }}
    </p>
  </div>
</template>

<script setup lang="ts">
/**
 * 快捷键设置：点击键位方框即可重新录制（Esc 取消），逐项「恢复默认」。
 * 覆盖内置常用命令与导航切换；录制时校验冲突与合法性并持久化。
 */

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NButton, useMessage } from 'naive-ui';
import { t } from '@/app/i18n';
import { DEFAULT_SHORTCUTS } from '@/app/default-shortcuts';
import { formatShortcutKeys } from '@/app/shortcuts';
import { NAV_SHORTCUT_LIMIT } from '@/layouts/nav-items';
import { useNavEntries } from '@/layouts/use-nav-entries';
import { usePluginRuntimeStore } from '@/plugin-runtime/runtime.store';
import { useShortcutsStore } from '../stores/shortcuts.store';

interface ShortcutRow {
  id: string;
  title: string;
  desc: string;
  defaultShortcut: string;
}

const shortcuts = useShortcutsStore();
const runtime = usePluginRuntimeStore();
const navEntries = useNavEntries();
const message = useMessage();

const isMac = navigator.userAgent.includes('Mac');
const recordingId = ref<string>();
const savingId = ref<string>();
const recordError = ref('');

/** 设置行：内置常用命令 + 导航切换（默认 Cmd/Ctrl+1..9） */
const entries = computed<ShortcutRow[]>(() => [
  ...DEFAULT_SHORTCUTS.map((entry) => ({
    id: entry.id,
    title: t(entry.titleKey),
    desc: t(entry.descKey),
    defaultShortcut: entry.shortcut
  })),
  ...navEntries.value.slice(0, NAV_SHORTCUT_LIMIT).map((nav, index) => ({
    id: `nav:${nav.key}`,
    title: nav.label,
    desc: t('settings.shortcutDesc.nav'),
    defaultShortcut: `CmdOrCtrl+${index + 1}`
  }))
]);

const shortcutKeys = (shortcut: string): string[] => formatShortcutKeys(shortcut, isMac);
const resolveEntry = (entry: ShortcutRow): string =>
  shortcuts.overrides[entry.id] ?? entry.defaultShortcut;

/**
 * 把键盘事件归一化为快捷键声明；纯修饰键或缺少 ⌘/Ctrl/Alt（且非功能键）时返回 undefined。
 */
const toShortcut = (event: KeyboardEvent): string | undefined => {
  const key = event.key;
  if (key === 'Meta' || key === 'Control' || key === 'Shift' || key === 'Alt') return undefined;
  const primary = event.metaKey || event.ctrlKey || event.altKey;
  const isFunctionKey = /^F\d{1,2}$/.test(key);
  if (!primary && !isFunctionKey) return undefined;

  const modifiers: string[] = [];
  if (event.metaKey || event.ctrlKey) modifiers.push('CmdOrCtrl');
  if (event.altKey) modifiers.push('Alt');
  if (event.shiftKey) modifiers.push('Shift');

  // 字母/数字优先用 event.code，避免 Alt 组合时 event.key 变成符号字符
  let normalized: string;
  if (/^Key[A-Z]$/.test(event.code)) normalized = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) normalized = event.code.slice(5);
  else if (key === ' ') normalized = 'Space';
  else if (key === 'Escape') normalized = 'Esc';
  else if (key.length === 1) normalized = key.toUpperCase();
  else normalized = key;
  return [...modifiers, normalized].join('+');
};

/**
 * 检测冲突：与其它命令、导航项、插件命令重复时返回冲突项名称。
 */
const conflictWith = (shortcut: string, selfId: string): string | undefined => {
  const normalized = shortcut.toLowerCase();
  for (const entry of entries.value) {
    if (entry.id === selfId) continue;
    if (resolveEntry(entry).toLowerCase() === normalized) return entry.title;
  }
  for (const command of runtime.availableCommands) {
    if (command.id === selfId) continue;
    if ((command.shortcut ?? '').toLowerCase() === normalized) return command.title;
  }
  return undefined;
};

const cancelRecord = (): void => {
  recordingId.value = undefined;
  recordError.value = '';
};

const toggleRecord = (id: string): void => {
  if (recordingId.value === id) {
    cancelRecord();
    return;
  }
  recordingId.value = id;
  recordError.value = '';
};

const reset = (id: string): void => {
  shortcuts
    .resetShortcut(id)
    .then(() => message.success(t('settings.shortcutSaved')))
    .catch(() => message.error(t('settings.shortcutSaveFailed')));
};

const onKeydown = (event: KeyboardEvent): void => {
  if (!recordingId.value) return;
  event.preventDefault();
  event.stopPropagation();
  if (savingId.value) return;
  if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    cancelRecord();
    return;
  }
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
  const shortcut = toShortcut(event);
  if (!shortcut) {
    recordError.value = t('settings.shortcutInvalid');
    message.error(recordError.value);
    return;
  }
  const conflict = conflictWith(shortcut, recordingId.value);
  if (conflict) {
    recordError.value = t('settings.shortcutConflict', { name: conflict });
    message.error(recordError.value);
    return;
  }
  const id = recordingId.value;
  savingId.value = id;
  recordError.value = '';
  shortcuts
    .setShortcut(id, shortcut)
    .then(() => message.success(t('settings.shortcutSaved')))
    .catch(() => message.error(t('settings.shortcutSaveFailed')))
    .finally(() => {
      savingId.value = undefined;
      cancelRecord();
    });
};

const onPointerDownOutside = (event: PointerEvent): void => {
  if (!recordingId.value) return;
  const holder = (event.target as HTMLElement | null)?.closest('[data-shortcut-id]');
  if (holder?.getAttribute('data-shortcut-id') === recordingId.value) return;
  cancelRecord();
};

// 录制中若对应行消失（插件导航项被移除等），取消录制
watch(entries, (list) => {
  if (recordingId.value && !list.some((entry) => entry.id === recordingId.value)) {
    cancelRecord();
  }
});

onMounted(() => {
  window.addEventListener('keydown', onKeydown, true);
  document.addEventListener('pointerdown', onPointerDownOutside, true);
  window.addEventListener('blur', cancelRecord);
  if (!Object.keys(shortcuts.overrides).length) {
    shortcuts.load().catch(() => undefined);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown, true);
  document.removeEventListener('pointerdown', onPointerDownOutside, true);
  window.removeEventListener('blur', cancelRecord);
});
</script>

<style scoped lang="less">
.nh-shortcuts__hint {
  margin: 0 0 12px;
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

// 分组列表：行之间只留分隔线，不再各自成卡片
.nh-shortcuts__list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--nh-border-subtle);
  border-radius: 12px;
  background: var(--nh-surface-elevated);
  overflow: hidden;
}

.nh-shortcuts__row {
  display: flex;
  min-height: 60px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  transition: background var(--nh-duration-fast) var(--nh-ease-standard);
}

.nh-shortcuts__row + .nh-shortcuts__row {
  border-top: 1px solid var(--nh-border-subtle);
}

.nh-shortcuts__row:hover {
  background: var(--nh-surface-hover);
}

.nh-shortcuts__copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.nh-shortcuts__copy-head {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.nh-shortcuts__copy strong {
  color: var(--nh-color-text-primary);
  font-size: 13px;
  font-weight: 600;
}

.nh-shortcuts__desc {
  overflow: hidden;
  color: var(--nh-color-text-secondary);
  font-size: 11px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nh-shortcuts__modified {
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--nh-color-accent) 12%, transparent);
  color: var(--nh-color-accent);
  font-size: 10px;
}

.nh-shortcuts__actions {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 14px;
  padding-left: 8px;
}

// 键位方框：点击进入录制，录制中显示强调描边与聚焦环
.nh-shortcuts__field {
  display: inline-flex;
  min-width: 120px;
  height: 32px;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 8px;
  border: 1px solid var(--nh-border-subtle);
  border-radius: 8px;
  background: var(--nh-surface-base);
  color: var(--nh-color-text-primary);
  cursor: pointer;
  transition:
    border-color var(--nh-duration-fast) var(--nh-ease-standard),
    box-shadow var(--nh-duration-fast) var(--nh-ease-standard);
}

.nh-shortcuts__field:disabled {
  cursor: default;
}

.nh-shortcuts__field:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--nh-color-accent) 40%, var(--nh-border-subtle));
}

// 加 :not(:disabled) 提高优先级，确保覆盖 hover 态
.nh-shortcuts__field.is-recording:not(:disabled) {
  border-color: var(--nh-color-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--nh-color-accent) 14%, transparent);
}

.nh-shortcuts__field.is-error:not(:disabled) {
  border-color: var(--nh-color-danger);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--nh-color-danger) 16%, transparent);
}

.nh-shortcuts__field-text {
  color: var(--nh-color-text-secondary);
  font-size: 12px;
}

.nh-shortcuts__key {
  display: inline-flex;
  min-width: 20px;
  height: 20px;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border: 1px solid var(--nh-border-subtle);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: var(--nh-surface-elevated);
  color: var(--nh-color-text-primary);
  font-family: var(--nh-font-mono);
  font-size: 11px;
  line-height: 1;
}

.nh-shortcuts__tip {
  margin: 10px 2px 0;
  color: var(--nh-color-text-secondary);
  font-size: 11px;
  line-height: 1.5;
}

.nh-shortcuts__tip.is-error {
  color: var(--nh-color-danger);
}
</style>
