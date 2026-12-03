/**
 * 统一登录 IPC：发起/退出登录、读取登录态。
 */

import { ipcMain } from 'electron';
import { mt } from '../i18n';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import { fail, ok, type Result } from '@shared/ipc/result';
import type { AuthState } from '@shared/ipc/contracts';
import { getSsoState, logoutSso, startSsoLogin } from '../services/auth/sso-service';

/**
 * 注册统一登录处理器。
 */
export const registerAuthIpc = (): void => {
  ipcMain.handle(IPC_CHANNELS.authLogin, async (): Promise<Result<{ started: boolean }>> => {
    try {
      await startSsoLogin();
      return ok({ started: true });
    } catch {
      return fail('AUTH_LOGIN_FAILED', mt('ipc.authLoginFailed'));
    }
  });

  ipcMain.handle(IPC_CHANNELS.authLogout, async (): Promise<Result<AuthState>> => {
    try {
      return ok(await logoutSso());
    } catch {
      return fail('AUTH_LOGOUT_FAILED', mt('ipc.authLogoutFailed'));
    }
  });

  ipcMain.handle(IPC_CHANNELS.authGetState, async (): Promise<Result<AuthState>> => {
    try {
      return ok(await getSsoState());
    } catch {
      return fail('AUTH_STATE_FAILED', mt('ipc.authStateFailed'));
    }
  });
};
