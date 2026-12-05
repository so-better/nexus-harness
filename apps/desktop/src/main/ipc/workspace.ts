/**
 * 工作区 IPC：当前只提供系统目录选择，完整工作区模型后续接入。
 */

import { mt } from '../i18n';
import { dialog, ipcMain } from 'electron';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, sep } from 'node:path';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import type {
  WorkspaceImagePreviewResult,
  WorkspaceRootSelection,
  WorkspaceFileReference
} from '@shared/ipc/contracts';
import {
  workspaceAuthorizationResolveInputSchema,
  workspaceChooseRootInputSchema,
  workspaceFileSearchInputSchema,
  workspaceImageReadInputSchema
} from '@shared/ipc/contracts';
import { EventStore } from '../services/session/event-store';
import { createSessionService } from '../services/session/create-session-service';
import { getDatabase } from '../services/storage/database';
import { searchWorkspaceFiles } from '../services/workspace/file-search-service';
import { fail, ok, type Result } from '@shared/ipc/result';
import { workspaceAuthService } from '../services/agent/workspace-auth-service';
import { imageMimeForName } from '@shared/files';
import { isSensitivePath } from '@nexus/runtime-utils';

/**
 * 注册 workspace:chooseRoot；取消时返回空集合而非错误。
 */
export const registerWorkspaceIpc = (): void => {
  const db = getDatabase();
  const events = new EventStore(db);
  const sessions = createSessionService(db, events);

  ipcMain.handle(
    IPC_CHANNELS.workspaceSearchFiles,
    async (_event, rawInput: unknown): Promise<Result<WorkspaceFileReference[]>> => {
      const parsed = workspaceFileSearchInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('WORKSPACE_INVALID_INPUT', mt('ipc.workspaceSearchInvalid'));
      if (!sessions.get(parsed.data.sessionId)) {
        return fail(
          'SESSION_NOT_FOUND',
          mt('ipc.sessionNotFoundId', { id: parsed.data.sessionId })
        );
      }
      try {
        const roots = sessions.listRoots(parsed.data.sessionId).map((root) => root.path);
        return ok(await searchWorkspaceFiles(roots, parsed.data.query, parsed.data.limit ?? 20));
      } catch (error) {
        return fail(
          'WORKSPACE_SEARCH_FAILED',
          error instanceof Error ? error.message : mt('ipc.workspaceSearchFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.workspaceReadImage,
    async (_event, rawInput: unknown): Promise<Result<WorkspaceImagePreviewResult>> => {
      const parsed = workspaceImageReadInputSchema.safeParse(rawInput);
      if (!parsed.success) return fail('WORKSPACE_INVALID_INPUT', mt('ipc.workspaceImageInvalid'));
      const session = sessions.get(parsed.data.sessionId);
      if (!session) return fail('SESSION_NOT_FOUND', mt('ipc.sessionNotFound'));
      if (!isAbsolute(parsed.data.path))
        return fail('WORKSPACE_PATH_INVALID', mt('ipc.workspaceImageAbsolutePathRequired'));
      try {
        const real = await realpath(parsed.data.path);
        const roots = await Promise.all(
          sessions.listRoots(parsed.data.sessionId).map((root) => realpath(root.path))
        );
        const allowed = roots.some((root) => real === root || real.startsWith(`${root}${sep}`));
        if (!allowed) return fail('WORKSPACE_PATH_DENIED', mt('ipc.workspaceImagePathDenied'));
        if (isSensitivePath(real))
          return fail('WORKSPACE_PATH_DENIED', mt('ipc.workspaceSensitivePathDenied'));
        const mime = imageMimeForName(real);
        if (!mime) return fail('WORKSPACE_NOT_IMAGE', mt('ipc.workspaceNotImage'));
        const info = await stat(real);
        if (!info.isFile()) return fail('WORKSPACE_NOT_IMAGE', mt('ipc.workspaceNotFile'));
        if (info.size > 8 * 1024 * 1024)
          return fail('WORKSPACE_IMAGE_TOO_LARGE', mt('ipc.workspaceImageTooLarge'));
        return ok({ mime, base64: (await readFile(real)).toString('base64') });
      } catch (error) {
        return fail(
          'WORKSPACE_IMAGE_READ_FAILED',
          error instanceof Error ? error.message : mt('ipc.workspaceImageReadFailed')
        );
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.workspaceAuthorizationResolve,
    async (event, rawInput: unknown): Promise<Result<{ resolved: boolean }>> => {
      const parsed = workspaceAuthorizationResolveInputSchema.safeParse(rawInput);
      if (!parsed.success)
        return fail('WORKSPACE_INVALID_INPUT', mt('ipc.workspaceAuthorizationInvalid'));
      const resolved = workspaceAuthService.resolve(
        parsed.data.requestId,
        parsed.data.decision,
        event.sender.id
      );
      return resolved
        ? ok({ resolved: true })
        : fail('WORKSPACE_AUTHORIZATION_NOT_FOUND', mt('ipc.workspaceAuthorizationExpired'));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.workspaceChooseRoot,
    async (_event, rawInput: unknown): Promise<Result<WorkspaceRootSelection>> => {
      const parsed = workspaceChooseRootInputSchema.safeParse(rawInput);
      if (!parsed.success)
        return fail('WORKSPACE_INVALID_INPUT', mt('ipc.workspaceChooseRootInvalid'));
      try {
        const result = await dialog.showOpenDialog({
          title: mt('dialog.selectWorkspace'),
          properties: ['openDirectory', 'createDirectory'],
          ...(parsed.data?.defaultPath ? { defaultPath: parsed.data.defaultPath } : {})
        });
        if (result.canceled) return ok({ paths: [] });
        return ok({ paths: result.filePaths });
      } catch (error) {
        return fail(
          'WORKSPACE_CHOOSE_FAILED',
          error instanceof Error ? error.message : mt('ipc.workspaceChooseFailed')
        );
      }
    }
  );
};
