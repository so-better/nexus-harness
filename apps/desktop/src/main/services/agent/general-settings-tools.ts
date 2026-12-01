/**
 * 通用设置工具：语言、开机自启与通知角标；不涉及任何密钥。
 */
import { z } from 'zod';
import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import type { GeneralSettingsState } from '@shared/ipc/contracts';
import { languageSchema, notificationBadgeStyleSchema } from '@shared/ipc/contracts';
import { applyAutoLaunch, loadAutoLaunch, saveAutoLaunch } from '../settings/startup-settings';
import { loadLanguage, saveLanguage } from '../settings/language-settings';
import { loadNotificationBadge, saveNotificationBadge } from '../settings/notification-settings';
import {
  setNotificationBadgeStyle,
  setNotificationLanguage
} from '../notifications/notification-service';

export interface GeneralSettingsToolOptions {
  settingsDir?: string;
  onChange?: (state: GeneralSettingsState) => void;
}

export const loadGeneralSettings = async (settingsDir?: string): Promise<GeneralSettingsState> => {
  const [language, autoLaunch, notificationBadge] = await Promise.all([
    loadLanguage(settingsDir),
    loadAutoLaunch(settingsDir),
    loadNotificationBadge(settingsDir)
  ]);
  return { language, autoLaunch, notificationBadge };
};

const generalGetSchema = z.object({}).strict();
const generalUpdateSchema = z
  .object({
    language: languageSchema.optional(),
    autoLaunch: z.boolean().optional(),
    notificationBadge: notificationBadgeStyleSchema.optional()
  })
  .strict()
  .refine(
    (value) =>
      value.language !== undefined ||
      value.autoLaunch !== undefined ||
      value.notificationBadge !== undefined,
    // 校验信息（英文）：至少需要一个设置项
    { message: 'At least one setting is required' }
  );

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  requiresApproval: boolean
): AgentToolDefinition => ({
  name,
  description,
  permission: requiresApproval ? 'write' : 'read',
  requiresApproval,
  inputSchema: { type: 'object', properties, required, additionalProperties: false }
});

export const generalSettingsToolDefinitions: AgentToolDefinition[] = [
  // 工具说明（英文）：读取语言、开机自启和通知角标设置
  tool(
    'general_settings_get',
    'Read language, auto-launch on startup, and notification badge settings.',
    {},
    [],
    false
  ),
  // 工具说明（英文）：修改语言、开机自启或通知角标
  tool(
    'general_settings_update',
    'Update language, auto-launch on startup, or notification badge; provide at least one.',
    {
      language: { type: 'string', enum: ['zh-CN', 'en-US'] },
      autoLaunch: { type: 'boolean' },
      notificationBadge: { type: 'string', enum: ['dot', 'count'] }
    },
    [],
    true
  )
];

const success = (state: GeneralSettingsState): ToolExecutionResult => ({
  ok: true,
  output: JSON.stringify(state)
});

const failure = (code: string, message: string): ToolExecutionResult => ({
  ok: false,
  output: '',
  error: { code, message }
});

/**
 * 执行通用设置工具；写操作先应用系统副作用，再持久化并广播快照。
 */
export const executeGeneralSettingsTool = async (
  name: string,
  input: unknown,
  options: GeneralSettingsToolOptions = {}
): Promise<ToolExecutionResult> => {
  if (name === 'general_settings_get') {
    // 错误信息（英文）：参数不合法
    if (!generalGetSchema.safeParse(input).success) {
      return failure('GENERAL_SETTINGS_INVALID_INPUT', 'Invalid parameters');
    }
    return success(await loadGeneralSettings(options.settingsDir));
  }

  // 错误信息（英文）：未知通用设置操作
  if (name !== 'general_settings_update') {
    return failure('GENERAL_SETTINGS_UNKNOWN_ACTION', `Unknown general settings action: ${name}`);
  }

  const parsed = generalUpdateSchema.safeParse(input);
  // 错误信息（英文）：通用设置参数不合法
  if (!parsed.success) {
    return failure('GENERAL_SETTINGS_INVALID_INPUT', 'Invalid general settings parameters');
  }
  const data = parsed.data;

  try {
    if (data.autoLaunch !== undefined) {
      if (!applyAutoLaunch(data.autoLaunch)) {
        // 错误信息（英文）：无法更新系统开机自启设置
        return failure(
          'GENERAL_SETTINGS_AUTO_LAUNCH_FAILED',
          'Failed to update the system auto-launch setting'
        );
      }
      await saveAutoLaunch(data.autoLaunch, options.settingsDir);
    }

    if (data.language !== undefined) {
      await saveLanguage(data.language, options.settingsDir);
      setNotificationLanguage(data.language);
    }

    if (data.notificationBadge !== undefined) {
      await saveNotificationBadge(data.notificationBadge, options.settingsDir);
      setNotificationBadgeStyle(data.notificationBadge);
    }

    const state = await loadGeneralSettings(options.settingsDir);
    options.onChange?.(state);
    return success(state);
  } catch (error) {
    // 错误信息（英文）：更新通用设置失败
    return failure(
      'GENERAL_SETTINGS_UPDATE_FAILED',
      error instanceof Error ? error.message : 'Failed to update general settings'
    );
  }
};
