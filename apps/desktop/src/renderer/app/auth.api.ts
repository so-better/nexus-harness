/**
 * 统一登录 API：封装 window.nexus.auth，组件不直接访问 nexus。
 */

import { nexus } from '@/app/nexus-bridge';
import { unwrap } from '@/app/ipc';
import type { AuthState } from '@shared/ipc/contracts';

/** 发起 so-better 登录：主进程生成 PKCE 并用系统浏览器打开授权页。 */
export const loginWithSso = async (): Promise<boolean> => unwrap(await nexus.auth.login()).started;

/** 退出登录，清除本地账户。 */
export const logoutSso = async (): Promise<AuthState> => unwrap(await nexus.auth.logout());

/** 读取当前登录态。 */
export const getAuthState = async (): Promise<AuthState> => unwrap(await nexus.auth.getState());

/** 订阅登录态变化。 */
export const onAuthChanged = (handler: (state: AuthState) => void): (() => void) =>
  nexus.auth.onChanged(handler);
