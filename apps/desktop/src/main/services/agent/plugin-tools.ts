/**
 * 插件工具：列出、创建、导入、刷新、启用与停用插件。
 */
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import type { PluginHost } from '../plugins/plugin-host';
import { getPluginHost } from '../plugins/plugin-host-instance';
import { importPluginDirectory, inspectPluginDirectory } from '../plugins/plugin-import-service';
import { getAppDataPaths, getBuiltinPluginsDirectory } from '../storage/paths';
import type { FileService } from '../files/file-service';

export interface PluginToolOptions {
  host?: PluginHost;
  pluginsDir?: string;
  fileService?: FileService;
  sessionId?: string;
}

const listSchema = z.object({}).strict();
const toggleSchema = z.object({ id: z.string().min(1), enabled: z.boolean() }).strict();
const deleteSchema = z.object({ id: z.string().min(1) }).strict();
const importSchema = z.object({ sourceDir: z.string().min(1) }).strict();
const readSchema = z
  .object({
    id: z.string().min(1),
    path: z.string().min(1).optional()
  })
  .strict();
const updateSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/),
    files: z.record(z.string(), z.string()).optional(),
    delete: z.array(z.string()).optional()
  })
  .strict()
  .refine((value) => Boolean(Object.keys(value.files ?? {}).length || value.delete?.length), {
    // 校验信息（英文）：至少需要 files 或 delete
    message: 'At least one of files or delete is required'
  });
const pluginWriteSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/),
    files: z.record(z.string(), z.string()).optional(),
    assets: z
      .array(z.object({ path: z.string().min(1), fileId: z.string().min(1) }).strict())
      .optional(),
    delete: z.array(z.string()).optional(),
    fromPluginId: z.string().min(1).optional(),
    overwrite: z.boolean().optional()
  })
  .strict()
  .refine(
    (value) =>
      Boolean(
        Object.keys(value.files ?? {}).length ||
        value.assets?.length ||
        value.delete?.length ||
        value.fromPluginId
      ),
    // 校验信息（英文）：至少需要 files、assets、delete 或 fromPluginId
    { message: 'At least one of files, assets, delete, or fromPluginId is required' }
  );
const createSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/),
    files: z.record(z.string(), z.string()).optional(),
    fromPluginId: z.string().min(1).optional(),
    overwrite: z.boolean().optional()
  })
  .strict()
  .refine((value) => Boolean(value.files || value.fromPluginId), {
    // 校验信息（英文）：至少需要 files 或 fromPluginId
    message: 'At least one of files or fromPluginId is required'
  });

const MAX_FILES = 200;
const MAX_FILE_BYTES = 2_000_000;
const MAX_TOTAL_BYTES = 5_000_000;
const MAX_READ_BYTES = 100_000;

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

export const pluginToolDefinitions: AgentToolDefinition[] = [
  // 工具说明（英文）：列出已发现插件的来源、启用状态和错误
  tool(
    'plugin_list',
    'List discovered plugins with their source, enablement, and errors.',
    {},
    [],
    false
  ),
  // 工具说明（英文）：读取已安装插件的契约与实现文件
  tool(
    'plugin_read',
    'Read an installed plugin\u2019s plugin.json or a specified file as a plugin contract and implementation reference; does not copy built-in plugins by default and does not depend on workspace authorization.',
    {
      id: { type: 'string' },
      path: { type: 'string' }
    },
    ['id'],
    false
  ),
  // 工具说明（英文）：重新扫描插件目录并热重载插件
  tool(
    'plugin_reload',
    'Rescan the plugin directory and hot-reload plugins; may execute the main-process code of enabled plugins.',
    {},
    [],
    true
  ),
  // 工具说明（英文）：启用或停用指定插件，内置插件只能停用
  tool(
    'plugin_set_enabled',
    'Enable or disable the specified plugin; built-in plugins can only be disabled, not uninstalled.',
    { id: { type: 'string' }, enabled: { type: 'boolean' } },
    ['id', 'enabled'],
    true
  ),
  // 工具说明（英文）：删除用户插件并清理插件存储
  tool(
    'plugin_delete',
    'Delete a user plugin and clear its storage; built-in plugins cannot be deleted.',
    { id: { type: 'string' } },
    ['id'],
    true
  ),
  // 工具说明（英文）：从指定目录导入插件
  tool(
    'plugin_import',
    'Import a plugin from the given directory, validating the manifest and entry, then rescan.',
    { sourceDir: { type: 'string' } },
    ['sourceDir'],
    true
  ),
  // 工具说明（英文）：统一创建或修改用户插件
  tool(
    'plugin_write',
    'Create or modify a user plugin in one call: files writes text/code, assets writes assets/ from a save_file/generate_image fileId, delete removes files; design per the plugin-development Skill, do not copy built-in plugins by default, only use fromPluginId when the user explicitly asks to copy or customize an existing plugin; one approval covers the whole change.',
    {
      id: { type: 'string' },
      files: { type: 'object', additionalProperties: { type: 'string' } },
      assets: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            fileId: { type: 'string' }
          },
          required: ['path', 'fileId']
        }
      },
      delete: { type: 'array', items: { type: 'string' } },
      fromPluginId: { type: 'string' },
      overwrite: { type: 'boolean' }
    },
    ['id'],
    true
  )
];

const success = (value: unknown): ToolExecutionResult => ({
  ok: true,
  output: JSON.stringify(value)
});

const failure = (code: string, message: string): ToolExecutionResult => ({
  ok: false,
  output: '',
  error: { code, message }
});

const getHost = (options: PluginToolOptions): PluginHost | undefined =>
  options.host ?? getPluginHost();

const getPluginsDir = (options: PluginToolOptions): string =>
  options.pluginsDir ?? getAppDataPaths().plugins;

/**
 * 校验插件文件相对路径，禁止绝对路径、目录穿越和空路径。
 */
const safePluginFile = (file: string): boolean => {
  const normalized = file.replace(/\\/g, '/');
  const segments = normalized.split('/');
  return (
    Boolean(normalized) &&
    !isAbsolute(file) &&
    !segments.some((segment) => !segment || segment === '.' || segment === '..') &&
    !normalized.includes('\0')
  );
};

/**
 * 将模型提供的文件写入临时插件目录，校验 manifest 后再原子替换目标目录。
 */
const writePluginFiles = async (
  pluginsDir: string,
  id: string,
  files: Record<string, string>,
  overwrite: boolean,
  host?: PluginHost,
  fromPluginId?: string
): Promise<{ path: string; manifest: unknown }> => {
  const entries = Object.entries(files);
  // 错误信息（英文）：files 或 fromPluginId 至少需要一项
  if (!entries.length && !fromPluginId)
    throw new Error('At least one of files or fromPluginId is required');
  // 错误信息（英文）：插件文件不能超过上限
  if (entries.length > MAX_FILES) throw new Error(`Plugin files cannot exceed ${MAX_FILES}`);
  // 错误信息（英文）：files 必须包含 plugin.json
  if (!fromPluginId && !files['plugin.json']) throw new Error('files must contain plugin.json');
  let totalBytes = 0;
  for (const [file, content] of entries) {
    // 错误信息（英文）：插件路径不合法
    if (!safePluginFile(file)) throw new Error(`Invalid plugin path: ${file}`);
    // 错误信息（英文）：插件文件包含空字符
    if (content.includes('\0')) throw new Error(`Plugin file contains a null character: ${file}`);
    totalBytes += Buffer.byteLength(content, 'utf8');
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
      // 错误信息（英文）：插件文件过大
      throw new Error(`Plugin file too large: ${file}`);
    }
  }
  // 错误信息（英文）：Total plugin size exceeds 5MB
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Total plugin size exceeds 5MB');

  await mkdir(pluginsDir, { recursive: true });
  const target = join(pluginsDir, id);
  if (!overwrite) {
    try {
      await stat(target);
      // 错误信息（英文）：插件目录已存在
      throw new Error('Plugin directory already exists; pass overwrite: true to overwrite');
    } catch (error) {
      // 上方抛出的“已存在”错误含 overwrite 提示，这里按关键字重新抛出
      if (error instanceof Error && error.message.includes('already exists')) throw error;
    }
  }
  const staging = await mkdtemp(join(pluginsDir, '.create-'));
  try {
    if (fromPluginId) {
      const source = host?.list().find((plugin) => plugin.id === fromPluginId);
      if (!source) throw new Error('The plugin to copy does not exist');
      let sourceDir = join(pluginsDir, fromPluginId);
      try {
        await stat(sourceDir);
      } catch {
        if (source?.source !== 'builtin')
          throw new Error('The plugin directory to copy does not exist');
        sourceDir = join(getBuiltinPluginsDirectory(), fromPluginId);
        await stat(sourceDir);
      }
      await cp(sourceDir, staging, { recursive: true, force: true });
      if (!files['plugin.json']) {
        const manifestPath = join(staging, 'plugin.json');
        const copied = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        copied['id'] = id;
        await writeFile(manifestPath, `${JSON.stringify(copied, null, 2)}\n`, 'utf8');
      }
    }
    for (const [file, content] of entries) {
      const targetFile = join(staging, file);
      await mkdir(dirname(targetFile), { recursive: true });
      await writeFile(targetFile, content, 'utf8');
    }
    const manifest = await inspectPluginDirectory(staging);
    if (manifest.id !== id) throw new Error('the plugin.json id does not match the directory id');
    const existing = host?.list().find((plugin) => plugin.id === id);
    if (existing?.source === 'builtin') throw new Error('Built-in plugins cannot be overwritten');
    const root = await realpath(staging);
    const realPluginsDir = await realpath(pluginsDir);
    if (!root.startsWith(`${realPluginsDir}/`))
      throw new Error('Plugin directory is out of bounds');
    const backup = join(pluginsDir, `.backup-${id}-${Date.now()}`);
    const hadTarget = await stat(target)
      .then(() => true)
      .catch(() => false);
    if (hadTarget) await rename(target, backup);
    try {
      await rename(staging, target);
    } catch (error) {
      if (hadTarget) await rename(backup, target).catch(() => undefined);
      throw error;
    }
    if (hadTarget) {
      await rm(backup, { recursive: true, force: true }).catch((error: unknown) => {
        console.error(`插件旧版本清理失败：${id}`, error);
      });
    }
    return { path: target, manifest };
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
};

const PLUGIN_ASSET_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf'
]);

interface PluginAssetPayload {
  path: string;
  content: Buffer;
  mime: string;
  bytes: number;
}

/**
 * 读取并校验插件二进制资源；先完成全部读取，避免写到一半才发现文件无效。
 */
const readPluginAssets = async (
  assets: Array<{ path: string; fileId: string }>,
  options: PluginToolOptions
): Promise<PluginAssetPayload[]> => {
  if (!assets.length) return [];
  if (!options.fileService || !options.sessionId) {
    throw new Error('File service or session is unavailable');
  }
  const payloads: PluginAssetPayload[] = [];
  for (const asset of assets) {
    if (!safePluginFile(asset.path) || !asset.path.startsWith('assets/')) {
      throw new Error(`Invalid plugin asset path: ${asset.path}`);
    }
    const extension = asset.path.slice(asset.path.lastIndexOf('.')).toLowerCase();
    if (!PLUGIN_ASSET_EXTENSIONS.has(extension)) {
      throw new Error(`Only image or font assets can be written: ${asset.path}`);
    }
    const file = await options.fileService.read(asset.fileId, options.sessionId, 20_000_000);
    const content = Buffer.from(file.base64, 'base64');
    if (content.byteLength > 20_000_000)
      throw new Error(`Plugin asset is too large: ${asset.path}`);
    payloads.push({ path: asset.path, content, mime: file.mime, bytes: content.byteLength });
  }
  return payloads;
};

/**
 * 以 staging 目录一次性写入插件源码和资源，成功后原子替换目标目录。
 */
const writePluginBundle = async (input: {
  pluginsDir: string;
  id: string;
  files: Record<string, string>;
  assets: PluginAssetPayload[];
  deletePaths: string[];
  overwrite: boolean;
  fromPluginId?: string;
  host: PluginHost;
}): Promise<{ path: string; manifest: unknown; assets: PluginAssetPayload[] }> => {
  const { pluginsDir, id, files, assets, deletePaths, overwrite, fromPluginId, host } = input;
  const entries = Object.entries(files);
  if (entries.length > MAX_FILES || deletePaths.length > MAX_FILES) {
    throw new Error(`Plugin must not exceed ${MAX_FILES} files`);
  }
  const existing = host.list().find((plugin) => plugin.id === id);
  if (existing?.source === 'builtin') throw new Error('Built-in plugins are read-only');
  if (existing && fromPluginId)
    throw new Error('fromPluginId cannot be used for an existing plugin');
  if (!existing && deletePaths.length) throw new Error('A new plugin cannot delete files');
  if (!existing && !fromPluginId && !files['plugin.json']) {
    throw new Error('A new plugin files must include plugin.json');
  }
  let totalBytes = 0;
  for (const [file, content] of entries) {
    if (!safePluginFile(file)) throw new Error(`Invalid plugin path: ${file}`);
    if (content.includes('\0')) throw new Error(`Plugin file contains a null character: ${file}`);
    totalBytes += Buffer.byteLength(content, 'utf8');
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
      throw new Error(`Plugin file is too large: ${file}`);
    }
  }
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Total plugin size exceeds 5MB');
  for (const file of deletePaths) {
    if (!safePluginFile(file)) throw new Error(`Invalid plugin path: ${file}`);
  }

  await mkdir(pluginsDir, { recursive: true });
  const target = join(pluginsDir, id);
  const targetExists = await stat(target)
    .then(() => true)
    .catch(() => false);
  if (!existing && !overwrite && targetExists) {
    throw new Error('Plugin directory already exists; pass overwrite: true to replace it');
  }
  if (existing && !targetExists) throw new Error('Plugin directory does not exist');

  const staging = await mkdtemp(join(pluginsDir, '.write-'));
  try {
    if (existing) {
      await cp(target, staging, { recursive: true, force: true });
    } else if (fromPluginId) {
      const source = host.list().find((plugin) => plugin.id === fromPluginId);
      if (!source) throw new Error('The plugin to copy does not exist');
      let sourceDir = join(pluginsDir, fromPluginId);
      try {
        await stat(sourceDir);
      } catch {
        if (source.source !== 'builtin')
          throw new Error('The plugin directory to copy does not exist');
        sourceDir = join(getBuiltinPluginsDirectory(), fromPluginId);
        await stat(sourceDir);
      }
      await cp(sourceDir, staging, { recursive: true, force: true });
      if (!files['plugin.json']) {
        const manifestPath = join(staging, 'plugin.json');
        const copied = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        copied['id'] = id;
        await writeFile(manifestPath, `${JSON.stringify(copied, null, 2)}\n`, 'utf8');
      }
    }

    for (const [file, content] of entries) {
      const targetFile = join(staging, file);
      await mkdir(dirname(targetFile), { recursive: true });
      await writeFile(targetFile, content, 'utf8');
    }
    for (const file of deletePaths) {
      await rm(join(staging, file), { recursive: true, force: true });
    }
    for (const asset of assets) {
      const targetFile = join(staging, asset.path);
      await mkdir(dirname(targetFile), { recursive: true });
      await writeFile(targetFile, asset.content);
    }

    const manifest = await inspectPluginDirectory(staging, host.getHostVersion());
    if (manifest.id !== id) throw new Error('the plugin.json id does not match the directory id');
    const root = await realpath(staging);
    const realPluginsDir = await realpath(pluginsDir);
    if (!root.startsWith(`${realPluginsDir}/`))
      throw new Error('Plugin directory is out of bounds');
    const backup = join(pluginsDir, `.backup-${id}-${Date.now()}`);
    if (targetExists) await rename(target, backup);
    try {
      await rename(staging, target);
    } catch (error) {
      if (targetExists) await rename(backup, target).catch(() => undefined);
      throw error;
    }
    if (targetExists) {
      await rm(backup, { recursive: true, force: true }).catch((error: unknown) => {
        console.error(`插件旧版本清理失败：${id}`, error);
      });
    }
    return { path: target, manifest, assets };
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
};

/**
 * 执行插件管理工具；创建/导入/启停后由调用方按需 reload。
 */
export const executePluginTool = async (
  name: string,
  input: unknown,
  options: PluginToolOptions = {}
): Promise<ToolExecutionResult> => {
  const host = getHost(options);
  if (!host) return failure('PLUGIN_HOST_UNAVAILABLE', 'Plugin host is not initialized');

  if (name === 'plugin_list') {
    if (!listSchema.safeParse(input).success)
      return failure('PLUGIN_INVALID_INPUT', 'Invalid arguments');
    return success({ plugins: host.list() });
  }

  const pluginsDir = getPluginsDir(options);

  if (name === 'plugin_read') {
    const parsed = readSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin read arguments');
    const plugin = host.list().find((item) => item.id === parsed.data.id);
    if (!plugin) return failure('PLUGIN_NOT_FOUND', 'Plugin not found');
    const relativePath = parsed.data.path ?? 'plugin.json';
    if (!safePluginFile(relativePath)) {
      return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin file path');
    }
    const candidates = [join(pluginsDir, plugin.id)];
    if (plugin.source === 'builtin') candidates.push(join(getBuiltinPluginsDirectory(), plugin.id));
    for (const directory of candidates) {
      try {
        const root = await realpath(directory);
        const target = await realpath(join(directory, relativePath));
        if (target !== root && !target.startsWith(`${root}/`)) continue;
        const info = await stat(target);
        if (!info.isFile()) continue;
        if (info.size > MAX_READ_BYTES) {
          return failure('PLUGIN_FILE_TOO_LARGE', 'Plugin file exceeds the 100KB limit');
        }
        return success({
          id: plugin.id,
          path: relativePath,
          content: await readFile(target, 'utf8')
        });
      } catch {
        // 尝试内置目录或其他可用目录
      }
    }
    return failure('PLUGIN_FILE_NOT_FOUND', 'Plugin file not found');
  }

  if (name === 'plugin_write') {
    const parsed = pluginWriteSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin write arguments');
    try {
      const assets = await readPluginAssets(parsed.data.assets ?? [], options);
      const written = await writePluginBundle({
        pluginsDir,
        id: parsed.data.id,
        files: parsed.data.files ?? {},
        assets,
        deletePaths: parsed.data.delete ?? [],
        overwrite: parsed.data.overwrite === true,
        ...(parsed.data.fromPluginId ? { fromPluginId: parsed.data.fromPluginId } : {}),
        host
      });
      return success({
        id: parsed.data.id,
        path: written.path,
        manifest: written.manifest,
        assets: written.assets.map(({ path, mime, bytes }) => ({ path, mime, bytes })),
        plugins: await host.reload()
      });
    } catch (error) {
      return failure(
        'PLUGIN_WRITE_FAILED',
        error instanceof Error ? error.message : 'Failed to write plugin'
      );
    }
  }

  if (name === 'plugin_reload') {
    if (!listSchema.safeParse(input).success)
      return failure('PLUGIN_INVALID_INPUT', 'Invalid arguments');
    try {
      return success({ plugins: await host.reload() });
    } catch (error) {
      return failure(
        'PLUGIN_RELOAD_FAILED',
        error instanceof Error ? error.message : 'Failed to refresh plugins'
      );
    }
  }

  if (name === 'plugin_set_enabled') {
    const parsed = toggleSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin arguments');
    if (!host.list().some((plugin) => plugin.id === parsed.data.id)) {
      return failure('PLUGIN_NOT_FOUND', 'Plugin not found');
    }
    try {
      return success({ plugins: await host.setEnabled(parsed.data.id, parsed.data.enabled) });
    } catch (error) {
      return failure(
        'PLUGIN_TOGGLE_FAILED',
        error instanceof Error ? error.message : 'Failed to update plugin state'
      );
    }
  }

  if (name === 'plugin_delete') {
    const parsed = deleteSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin arguments');
    const existing = host.list().find((plugin) => plugin.id === parsed.data.id);
    if (!existing) return failure('PLUGIN_NOT_FOUND', 'Plugin not found');
    if (existing.source === 'builtin') {
      return failure(
        'PLUGIN_BUILTIN_READONLY',
        'Built-in plugins cannot be deleted, only disabled'
      );
    }
    try {
      return success({ plugins: await host.uninstall(parsed.data.id) });
    } catch (error) {
      return failure(
        'PLUGIN_DELETE_FAILED',
        error instanceof Error ? error.message : 'Failed to delete plugin'
      );
    }
  }

  if (name === 'plugin_import') {
    const parsed = importSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin path');
    try {
      const inspected = await inspectPluginDirectory(parsed.data.sourceDir, host.getHostVersion());
      const existing = host.list().find((plugin) => plugin.id === inspected.id);
      if (existing?.source === 'builtin') {
        return failure(
          'PLUGIN_BUILTIN_PROTECTED',
          'Cannot import a directory with the same name as a built-in plugin'
        );
      }
      const manifest = await importPluginDirectory({
        sourceDir: parsed.data.sourceDir,
        pluginsDir,
        hostVersion: host.getHostVersion()
      });
      return success({ manifest, plugins: await host.reload() });
    } catch (error) {
      return failure(
        'PLUGIN_IMPORT_FAILED',
        error instanceof Error ? error.message : 'Failed to import plugin'
      );
    }
  }

  if (name === 'plugin_update') {
    const parsed = updateSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin update arguments');
    const existing = host.list().find((plugin) => plugin.id === parsed.data.id);
    if (!existing) return failure('PLUGIN_NOT_FOUND', 'Plugin not found');
    if (existing.source === 'builtin')
      return failure('PLUGIN_BUILTIN_READONLY', 'Built-in plugins cannot be modified');
    const target = join(pluginsDir, parsed.data.id);
    const backup = join(pluginsDir, `.backup-${parsed.data.id}-${Date.now()}`);
    let staging = '';
    try {
      await stat(target);
      staging = await mkdtemp(join(pluginsDir, '.update-'));
      await cp(target, staging, { recursive: true, force: true });
      const files = parsed.data.files ?? {};
      if (Object.keys(files).length > MAX_FILES)
        throw new Error(`Plugin must not exceed ${MAX_FILES} files`);
      if ((parsed.data.delete?.length ?? 0) > MAX_FILES)
        throw new Error(`Cannot delete more than ${MAX_FILES} files`);
      let totalBytes = 0;
      for (const [file, content] of Object.entries(files)) {
        if (!safePluginFile(file)) throw new Error(`Invalid plugin path: ${file}`);
        totalBytes += Buffer.byteLength(content, 'utf8');
        if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
          throw new Error(`Plugin file is too large: ${file}`);
        }
        const targetFile = join(staging, file);
        await mkdir(dirname(targetFile), { recursive: true });
        await writeFile(targetFile, content, 'utf8');
      }
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Total plugin size exceeds 5MB');
      for (const file of parsed.data.delete ?? []) {
        if (!safePluginFile(file)) throw new Error(`Invalid plugin path: ${file}`);
        await rm(join(staging, file), { recursive: true, force: true });
      }
      const manifest = await inspectPluginDirectory(staging);
      if (manifest.id !== parsed.data.id) throw new Error('Cannot change the plugin id via update');
      const hadTarget = await stat(target)
        .then(() => true)
        .catch(() => false);
      if (hadTarget) await rename(target, backup);
      try {
        await rename(staging, target);
      } catch (error) {
        if (hadTarget) await rename(backup, target).catch(() => undefined);
        throw error;
      }
      if (hadTarget) {
        await rm(backup, { recursive: true, force: true }).catch((error: unknown) => {
          console.error(`插件旧版本清理失败：${parsed.data.id}`, error);
        });
      }
      return success({ path: target, manifest, plugins: await host.reload() });
    } catch (error) {
      if (staging) await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      return failure(
        'PLUGIN_UPDATE_FAILED',
        error instanceof Error ? error.message : 'Failed to update plugin'
      );
    }
  }

  if (name === 'plugin_create') {
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) return failure('PLUGIN_INVALID_INPUT', 'Invalid plugin file arguments');
    try {
      const created = await writePluginFiles(
        pluginsDir,
        parsed.data.id,
        parsed.data.files ?? {},
        parsed.data.overwrite === true,
        host,
        parsed.data.fromPluginId
      );
      return success({ ...created, plugins: await host.reload() });
    } catch (error) {
      return failure(
        'PLUGIN_CREATE_FAILED',
        error instanceof Error ? error.message : 'Failed to create plugin'
      );
    }
  }

  return failure('PLUGIN_UNKNOWN_ACTION', `Unknown plugin action: ${name}`);
};
