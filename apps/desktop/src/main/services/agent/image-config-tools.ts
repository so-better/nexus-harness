/**
 * 生图模型配置工具：读写 image.json，但任何面向模型的输入/输出都经过脱敏。
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import { imageTemplateSchema, type ImageConfig, type ImageTemplate } from '@shared/image';
import { loadImageSettings, saveImageSettings } from '../settings/image-settings';

const API_KEY_PLACEHOLDER = '{{api_key}}';
const MASK = '••••';
const SENSITIVE_KEYS = new Set([
  'apikey',
  'api_key',
  'authorization',
  'authtoken',
  'accesstoken',
  'token',
  'secret',
  'password',
  'xapikey',
  'x_api_key'
]);

const normalizeKey = (key: string): string => key.replace(/[_-]/g, '').toLowerCase();

const isSensitiveKey = (key: string): boolean => SENSITIVE_KEYS.has(normalizeKey(key));

/**
 * 统一脱敏：长值保留首尾少量字符，短值完全遮蔽。
 */
export const maskSecret = (value: string): string =>
  value.length > 8 ? `${value.slice(0, 3)}${MASK}${value.slice(-4)}` : MASK;

const allowedSensitiveValue = (key: string, value: string): boolean => {
  const normalized = normalizeKey(key);
  const trimmed = value.trim();
  if (trimmed === API_KEY_PLACEHOLDER) return true;
  return normalized === 'authorization' && /^Bearer\s+\{\{api_key\}\}$/i.test(trimmed);
};

const redactUrl = (value: string): string => {
  if (!/^https?:\/\//i.test(value)) return redactString(value);
  try {
    const url = new URL(value);
    if (url.username) url.username = MASK;
    if (url.password) url.password = MASK;
    for (const key of [...url.searchParams.keys()]) {
      if (isSensitiveKey(key)) url.searchParams.set(key, MASK);
    }
    return url.toString();
  } catch {
    return redactString(value);
  }
};

const redactString = (value: string): string => {
  if (value.includes(API_KEY_PLACEHOLDER)) return value;
  if (/^Bearer\s+\S+/i.test(value)) return `Bearer ${maskSecret(value.replace(/^Bearer\s+/i, ''))}`;
  if (/^sk-[A-Za-z0-9_-]{8,}/.test(value)) return maskSecret(value);
  return value;
};

const redactValue = (value: unknown, parentKey?: string): unknown => {
  if (typeof value === 'string') {
    if (parentKey && isSensitiveKey(parentKey)) {
      if (value.includes(API_KEY_PLACEHOLDER)) return value;
      return normalizeKey(parentKey) === 'authorization'
        ? `Bearer ${API_KEY_PLACEHOLDER}`
        : API_KEY_PLACEHOLDER;
    }
    return redactUrl(value);
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        redactValue(item, key)
      ])
    );
  }
  return value;
};

const assertNoSecrets = (value: unknown, path = 'template'): void => {
  if (typeof value === 'string') {
    if (/^\s*Bearer\s+(?!\{\{api_key\}\})/i.test(value) || /^\s*sk-[A-Za-z0-9_-]{8,}/.test(value)) {
      // 错误信息（英文）：包含原始密钥，请改用占位符
      throw new Error(`${path} contains a raw secret; use ${API_KEY_PLACEHOLDER} instead`);
    }
    if (/^https?:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        if (url.username || url.password) {
          // 错误信息（英文）：不能包含 URL 凭据，请改用占位符
          throw new Error(
            `${path} cannot contain URL credentials; use ${API_KEY_PLACEHOLDER} instead`
          );
        }
        for (const [key, item] of url.searchParams) {
          if (isSensitiveKey(key) && !allowedSensitiveValue(key, item)) {
            // 错误信息（英文）：URL 参数包含原始敏感信息，请改用占位符
            throw new Error(
              `${path} parameter ${key} contains raw sensitive data; use ${API_KEY_PLACEHOLDER} instead`
            );
          }
        }
      } catch (error) {
        if (error instanceof Error && error.message.includes('use ')) throw error;
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecrets(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      if (typeof item !== 'string' || !allowedSensitiveValue(key, item)) {
        // 错误信息（英文）：字段包含原始敏感信息，请改用占位符
        throw new Error(
          `${path}.${key} contains raw sensitive data; use ${API_KEY_PLACEHOLDER} instead`
        );
      }
      continue;
    }
    assertNoSecrets(item, `${path}.${key}`);
  }
};

/**
 * 对工具输入做深度脱敏，供 tool.requested 与审批详情展示。
 */
export const sanitizeImageConfigInput = (name: string, input: unknown): unknown => {
  if (!name.startsWith('image_config_') || !input || typeof input !== 'object') return input;
  return redactValue(input);
};

const redactTemplate = (template: ImageTemplate): ImageTemplate =>
  redactValue(template) as ImageTemplate;

const redactConfig = (config: ImageConfig): Record<string, unknown> => ({
  ...config,
  ...(config.apiKey ? { apiKey: maskSecret(config.apiKey) } : { apiKey: null }),
  hasApiKey: Boolean(config.apiKey),
  template: redactTemplate(config.template)
});

const imageConfigListSchema = z.object({}).strict();
const imageConfigTargetSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    model: z.string().min(1).optional()
  })
  .strict()
  .refine((value) => Boolean(value.id || value.name || value.model), {
    // 校验信息（英文）：需要 id、name 或 model
    message: 'id, name, or model is required'
  });
const imageConfigSaveSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    model: z.string().min(1),
    enabled: z.boolean().optional(),
    template: z.unknown()
  })
  .strict();
const imageConfigToggleSchema = imageConfigTargetSchema.and(z.object({ enabled: z.boolean() }));
const imageConfigDeleteSchema = imageConfigTargetSchema;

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

export const imageConfigToolDefinitions: AgentToolDefinition[] = [
  // 工具说明（英文）：列出生图模型配置，API Key 与敏感模板值只返回脱敏值
  tool(
    'image_config_list',
    'List image-generation model configs; API keys and sensitive template values are returned redacted.',
    {},
    [],
    false
  ),
  // 工具说明（英文）：读取一个生图模型配置
  tool(
    'image_config_get',
    'Read a single image-generation model config; API keys and sensitive template values are returned redacted.',
    {
      // 参数说明（英文）：配置 id
      id: { type: 'string', description: 'Config id' },
      // 参数说明（英文）：配置名称
      name: { type: 'string', description: 'Config name' },
      // 参数说明（英文）：模型名
      model: { type: 'string', description: 'Model name' }
    },
    [],
    false
  ),
  // 工具说明（英文）：新建或更新生图模型配置，禁止传入原始 API Key
  tool(
    'image_config_save',
    `Create or update an image-generation model config. Do not pass raw API keys or sensitive template values; use ${API_KEY_PLACEHOLDER} where a key is needed and let the user fill in the real key.`,
    {
      // 参数说明（英文）：更新已有配置时传入
      id: { type: 'string', description: 'Pass to update an existing config' },
      name: { type: 'string' },
      model: { type: 'string' },
      enabled: { type: 'boolean' },
      template: { type: 'object', additionalProperties: true }
    },
    ['name', 'model', 'template'],
    true
  ),
  // 工具说明（英文）：启用或停用生图模型配置
  tool(
    'image_config_toggle',
    'Enable or disable an image-generation model config.',
    {
      id: { type: 'string' },
      name: { type: 'string' },
      model: { type: 'string' },
      enabled: { type: 'boolean' }
    },
    ['enabled'],
    true
  ),
  // 工具说明（英文）：删除生图模型配置，不会删除已生成的图片
  tool(
    'image_config_delete',
    'Delete an image-generation model config; already generated images are not deleted.',
    {
      id: { type: 'string' },
      name: { type: 'string' },
      model: { type: 'string' }
    },
    [],
    true
  )
];

const failure = (code: string, message: string): ToolExecutionResult => ({
  ok: false,
  output: '',
  error: { code, message }
});

const success = (value: unknown): ToolExecutionResult => ({
  ok: true,
  output: JSON.stringify(value)
});

const findConfig = (
  configs: ImageConfig[],
  target: { id?: string | undefined; name?: string | undefined; model?: string | undefined }
): ImageConfig | undefined =>
  target.id
    ? configs.find((item) => item.id === target.id)
    : target.name
      ? configs.find((item) => item.name === target.name)
      : configs.find((item) => item.model === target.model);

const loadConfigs = async (settingsDir?: string): Promise<ImageConfig[]> =>
  (await loadImageSettings(settingsDir))?.configs ?? [];

const saveConfigs = async (configs: ImageConfig[], settingsDir?: string): Promise<void> => {
  await saveImageSettings({ configs }, settingsDir);
};

/**
 * 执行生图配置工具；所有读取都脱敏，所有写入都先禁止原始敏感值。
 */
export const executeImageConfigTool = async (
  name: string,
  input: unknown,
  settingsDir?: string
): Promise<ToolExecutionResult> => {
  const configs = await loadConfigs(settingsDir);

  if (name === 'image_config_list') {
    // 错误信息（英文）：参数不合法
    if (!imageConfigListSchema.safeParse(input).success)
      return failure('IMAGE_CONFIG_INVALID_INPUT', 'Invalid parameters');
    return success({ configs: configs.map(redactConfig) });
  }

  if (name === 'image_config_get') {
    const parsed = imageConfigTargetSchema.safeParse(input);
    // 错误信息（英文）：参数不合法
    if (!parsed.success) return failure('IMAGE_CONFIG_INVALID_INPUT', 'Invalid parameters');
    const config = findConfig(configs, parsed.data);
    // 错误信息（英文）：生图配置不存在
    if (!config)
      return failure(
        'IMAGE_CONFIG_NOT_FOUND',
        'Image-generation config not found; use image_config_list to query id/name/model'
      );
    return success(redactConfig(config));
  }

  if (name === 'image_config_save') {
    const parsed = imageConfigSaveSchema.safeParse(input);
    // 错误信息（英文）：参数不合法
    if (!parsed.success) return failure('IMAGE_CONFIG_INVALID_INPUT', 'Invalid parameters');
    try {
      assertNoSecrets(parsed.data.template);
    } catch (error) {
      // 错误信息（英文）：配置包含敏感信息
      return failure(
        'IMAGE_CONFIG_SECRET_REJECTED',
        error instanceof Error ? error.message : 'Config contains sensitive data'
      );
    }
    const template = imageTemplateSchema.safeParse(parsed.data.template);
    // 错误信息（英文）：生图模板不合法
    if (!template.success)
      return failure('IMAGE_CONFIG_INVALID_TEMPLATE', 'Invalid image-generation template');
    const rawTemplate = parsed.data.template as Record<string, unknown>;

    const existing = parsed.data.id
      ? configs.find((item) => item.id === parsed.data.id)
      : undefined;
    // AI 未提供 headers 时保留用户手动填写的认证头；显式传空对象才表示清空
    if (
      !Object.prototype.hasOwnProperty.call(rawTemplate, 'headers') &&
      existing?.template.headers
    ) {
      template.data.headers = existing.template.headers;
    }
    const config: ImageConfig = {
      id: parsed.data.id ?? randomUUID(),
      name: parsed.data.name,
      model: parsed.data.model,
      enabled: parsed.data.enabled ?? existing?.enabled ?? true,
      template: template.data,
      ...(existing?.apiKey ? { apiKey: existing.apiKey } : {})
    };
    const next = existing
      ? configs.map((item) => (item.id === config.id ? config : item))
      : [...configs, config];
    await saveConfigs(next, settingsDir);
    return success({ config: redactConfig(config), needsApiKey: !config.apiKey });
  }

  if (name === 'image_config_toggle') {
    const parsed = imageConfigToggleSchema.safeParse(input);
    // 错误信息（英文）：参数不合法
    if (!parsed.success) return failure('IMAGE_CONFIG_INVALID_INPUT', 'Invalid parameters');
    const existing = findConfig(configs, parsed.data);
    // 错误信息（英文）：生图配置不存在
    if (!existing) return failure('IMAGE_CONFIG_NOT_FOUND', 'Image-generation config not found');
    const config = { ...existing, enabled: parsed.data.enabled };
    await saveConfigs(
      configs.map((item) => (item.id === config.id ? config : item)),
      settingsDir
    );
    return success({ config: redactConfig(config) });
  }

  if (name === 'image_config_delete') {
    const parsed = imageConfigDeleteSchema.safeParse(input);
    // 错误信息（英文）：参数不合法
    if (!parsed.success) return failure('IMAGE_CONFIG_INVALID_INPUT', 'Invalid parameters');
    const existing = findConfig(configs, parsed.data);
    // 错误信息（英文）：生图配置不存在
    if (!existing) return failure('IMAGE_CONFIG_NOT_FOUND', 'Image-generation config not found');
    await saveConfigs(
      configs.filter((item) => item.id !== existing.id),
      settingsDir
    );
    return success({ deleted: existing.id, name: existing.name });
  }

  // 错误信息（英文）：未知生图配置操作
  return failure('IMAGE_CONFIG_UNKNOWN_ACTION', `Unknown image config action: ${name}`);
};
