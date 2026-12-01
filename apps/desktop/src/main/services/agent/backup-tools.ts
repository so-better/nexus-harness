/**
 * 迁移备份工具：导出、查询状态与暂存导入；恢复仍需重启应用。
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { app } from 'electron';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import type { AppDataPaths } from '../storage/paths';
import { getAppDataPaths } from '../storage/paths';
import { createBackup, getBackupStatus, stageBackup } from '../settings/backup-service';
import { hasOtherActiveRuns } from './run-registry';

export interface BackupToolOptions {
  paths?: AppDataPaths;
  database?: DatabaseSync;
  runId?: string;
}

const backupExportSchema = z.object({ path: z.string().min(1).optional() }).strict();
const backupImportSchema = z.object({ path: z.string().min(1) }).strict();
const backupStatusSchema = z.object({}).strict();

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

export const backupToolDefinitions: AgentToolDefinition[] = [
  // 工具说明（英文）：读取是否有等待重启恢复的备份，以及最近导出路径
  tool(
    'backup_status',
    'Read whether a backup is staged for restore on next start, and the most recent export path.',
    {},
    [],
    false
  ),
  // 工具说明（英文）：导出完整数据备份
  tool(
    'backup_export',
    'Export a full data backup; saved to the system Downloads folder by default; relative paths resolve against Downloads, or an absolute path can be given.',
    { path: { type: 'string' } },
    [],
    true
  ),
  // 工具说明（英文）：校验并暂存备份文件，下一次启动时恢复
  tool(
    'backup_import',
    'Validate and stage a backup file to restore on next start; relative paths resolve against Downloads; a restart is required.',
    { path: { type: 'string' } },
    ['path'],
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

const isInside = (parent: string, child: string): boolean => {
  const root = resolve(parent);
  const target = resolve(child);
  return target === root || target.startsWith(`${root}${sep}`);
};

const defaultBackupPath = (): string =>
  join(app.getPath('downloads'), `nexus-backup-${new Date().toISOString().slice(0, 10)}.zip`);

/**
 * 执行备份工具；导入只暂存，不热替换正在运行的数据库。
 */
export const executeBackupTool = async (
  name: string,
  input: unknown,
  options: BackupToolOptions = {}
): Promise<ToolExecutionResult> => {
  const paths = options.paths ?? getAppDataPaths();

  if (name === 'backup_status') {
    // 错误信息（英文）：参数不合法
    if (!backupStatusSchema.safeParse(input).success) {
      return failure('BACKUP_INVALID_INPUT', 'Invalid parameters');
    }
    return success(await getBackupStatus(paths));
  }

  if (name === 'backup_export') {
    const parsed = backupExportSchema.safeParse(input);
    // 错误信息（英文）：备份参数不合法
    if (!parsed.success) return failure('BACKUP_INVALID_INPUT', 'Invalid backup parameters');
    // 错误信息（英文）：数据库未初始化
    if (!options.database)
      return failure('BACKUP_DATABASE_UNAVAILABLE', 'Database is not initialized');
    if (hasOtherActiveRuns(options.runId)) {
      // 错误信息（英文）：有其他人任务正在运行，暂不能导出
      return failure('BACKUP_BUSY', 'Another task is running; cannot export now');
    }
    const destination = parsed.data.path
      ? isAbsolute(parsed.data.path)
        ? parsed.data.path
        : join(app.getPath('downloads'), parsed.data.path)
      : defaultBackupPath();
    const target = destination.toLowerCase().endsWith('.zip') ? destination : `${destination}.zip`;
    if (isInside(paths.root, target)) {
      // 错误信息（英文）：备份文件不能写入应用数据目录
      return failure(
        'BACKUP_INVALID_PATH',
        'Backup file cannot be written into the app data directory'
      );
    }
    let snapshotDir: string | undefined;
    try {
      await mkdir(dirname(target), { recursive: true });
      // 使用 SQLite 一致性快照，允许当前 Run 导出而不直接复制正在写入的数据库
      snapshotDir = await mkdtemp(join(tmpdir(), 'nexus-backup-snapshot-'));
      const snapshot = join(snapshotDir, 'nexus.db');
      const escaped = snapshot.replace(/'/g, "''");
      options.database.exec(`VACUUM INTO '${escaped}'`);
      return success(await createBackup(options.database, target, paths, snapshot));
    } catch (error) {
      // 错误信息（英文）：导出失败
      return failure(
        'BACKUP_EXPORT_FAILED',
        error instanceof Error ? error.message : 'Export failed'
      );
    } finally {
      if (snapshotDir) await rm(snapshotDir, { recursive: true, force: true });
    }
  }

  if (name === 'backup_import') {
    const parsed = backupImportSchema.safeParse(input);
    // 错误信息（英文）：备份路径不合法
    if (!parsed.success) return failure('BACKUP_INVALID_INPUT', 'Invalid backup path');
    if (hasOtherActiveRuns(options.runId)) {
      // 错误信息（英文）：有其他人任务正在运行，暂不能导入
      return failure('BACKUP_BUSY', 'Another task is running; cannot import now');
    }
    const source = isAbsolute(parsed.data.path)
      ? parsed.data.path
      : join(app.getPath('downloads'), parsed.data.path);
    try {
      const result = await stageBackup(source, paths);
      return success({ ...result, restartRequired: true });
    } catch (error) {
      // 错误信息（英文）：导入失败
      return failure(
        'BACKUP_IMPORT_FAILED',
        error instanceof Error ? error.message : 'Import failed'
      );
    }
  }

  // 错误信息（英文）：未知备份操作
  return failure('BACKUP_UNKNOWN_ACTION', `Unknown backup action: ${name}`);
};
