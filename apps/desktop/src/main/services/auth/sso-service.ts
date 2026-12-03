/**
 * so-better 统一登录（PKCE，纯客户端）：
 * 生成 PKCE 并用系统浏览器打开授权页，接收自定义协议回调后由主进程兑换授权码，
 * 只落地用户资料与授权到期时间，不保存令牌。
 */

import { app, BrowserWindow, shell } from 'electron';
import { z } from 'zod';
import { assertPublicUrl } from '@nexus/runtime-utils';
import { IPC_CHANNELS } from '@shared/ipc/channels';
import { ssoUserSchema, type AuthState, type SsoAccount } from '@shared/ipc/contracts';
import { clearAccount, loadAccount, saveAccount } from './account-store';
import {
  buildAuthorizeUrl,
  createCodeChallenge,
  createCodeVerifier,
  createState,
  isAuthorizationExpired,
  isSsoCallbackUrl,
  parseSsoCallback
} from './sso-pkce';

/** so-better 应用标识；需与后台「第三方应用」中配置一致。 */
export const SSO_APP_ID = 'nexus';

/** 打包态端点：站点前端授权页与 API 兑换接口（经 nginx /api 前缀）。 */
const PRODUCTION_ENDPOINTS = {
  authorizeUrl: 'https://www.so-better.cn/sso/authorize',
  exchangeUrl: 'https://www.so-better.cn/api/sso/exchangeCode',
  // 资源（头像）同样经 /api 前缀回源到 server 的 /s/files
  assetBaseUrl: 'https://www.so-better.cn/api'
};

/** 开发态端点：so-better 前端（vite 8080）与 server（3070，无 /api 前缀）。 */
const DEVELOPMENT_ENDPOINTS = {
  authorizeUrl: 'http://localhost:8080/sso/authorize',
  exchangeUrl: 'http://localhost:3070/sso/exchangeCode',
  assetBaseUrl: 'http://localhost:3070'
};

/** 兑换请求超时。 */
const EXCHANGE_TIMEOUT_MS = 10_000;
/** 一次授权请求的最长等待时间，超时视为失败。 */
const PENDING_TTL_MS = 10 * 60 * 1000;

/**
 * 解析当前生效的 so-better 端点：按 dev/打包选择，可用环境变量覆盖。
 * 返回 packaged 标记，开发态跳过 SSRF 校验以允许 localhost。
 */
const resolveSsoEndpoints = (): {
  authorizeUrl: string;
  exchangeUrl: string;
  assetBaseUrl: string;
  packaged: boolean;
} => {
  const base = app.isPackaged ? PRODUCTION_ENDPOINTS : DEVELOPMENT_ENDPOINTS;
  return {
    authorizeUrl: process.env.NEXUS_SSO_AUTHORIZE_URL ?? base.authorizeUrl,
    exchangeUrl: process.env.NEXUS_SSO_EXCHANGE_URL ?? base.exchangeUrl,
    assetBaseUrl: process.env.NEXUS_SSO_ASSET_BASE_URL ?? base.assetBaseUrl,
    packaged: app.isPackaged
  };
};

/** 把相对资源路径补全为绝对地址；已是 http(s) 则原样返回。 */
const normalizeAssetUrl = (path: string, assetBaseUrl: string): string => {
  if (!path || /^https?:\/\//i.test(path)) return path;
  return `${assetBaseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
};

/** 兑换接口响应契约；data.token 返回但不下发、不持久化。 */
const exchangeResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional(),
  data: z
    .object({
      token: z.string(),
      expire_time: z.number(),
      user: ssoUserSchema
    })
    .optional()
});

interface PendingLogin {
  state: string;
  verifier: string;
  createdAt: number;
}

let pending: PendingLogin | undefined;
let lastError: AuthState['error'] = null;

/** 汇总当前登录态：清理过期账户与超时请求。 */
const currentState = async (): Promise<AuthState> => {
  if (pending && Date.now() - pending.createdAt > PENDING_TTL_MS) {
    pending = undefined;
    lastError = 'failed';
  }
  const account = await loadAccount();
  if (account && isAuthorizationExpired(account.expireTime)) {
    await clearAccount();
    return { user: null, expireTime: null, error: lastError };
  }
  // 头像在 so-better 侧是相对路径，下发渲染层前补全为绝对地址
  const user = account
    ? {
        ...account.user,
        avatar: normalizeAssetUrl(account.user.avatar, resolveSsoEndpoints().assetBaseUrl)
      }
    : null;
  return {
    user,
    expireTime: account?.expireTime ?? null,
    error: lastError
  };
};

/** 把登录态广播给所有窗口。 */
const broadcast = async (): Promise<void> => {
  const state = await currentState();
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IPC_CHANNELS.authChanged, state);
  }
};

/** 用授权码 + code_verifier 兑换用户资料。 */
const exchangeCode = async (code: string, verifier: string): Promise<SsoAccount> => {
  const { exchangeUrl, packaged } = resolveSsoEndpoints();
  // 打包态强制公网校验；开发态允许 localhost
  const target = packaged ? await assertPublicUrl(exchangeUrl) : new URL(exchangeUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXCHANGE_TIMEOUT_MS);
  try {
    const response = await fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier }),
      signal: controller.signal,
      redirect: 'error'
    });
    if (!response.ok) throw new Error(`SSO exchange failed: HTTP ${response.status}`);
    const parsed = exchangeResponseSchema.parse(await response.json());
    if (parsed.code !== 200 || !parsed.data) {
      throw new Error(parsed.msg ?? 'SSO exchange failed');
    }
    // 保存用户资料、令牌与到期时间；令牌只在主进程使用
    return {
      user: parsed.data.user,
      token: parsed.data.token,
      expireTime: parsed.data.expire_time
    };
  } finally {
    clearTimeout(timer);
  }
};

/** 读取当前登录态。 */
export const getSsoState = (): Promise<AuthState> => currentState();

/**
 * 发起登录：生成 PKCE 与 state，用系统浏览器打开授权页。
 * 结果通过 auth:changed 广播，登录按钮只负责触发。
 */
export const startSsoLogin = async (): Promise<void> => {
  const verifier = createCodeVerifier();
  const state = createState();
  pending = { state, verifier, createdAt: Date.now() };
  lastError = null;
  const { authorizeUrl } = resolveSsoEndpoints();
  const url = buildAuthorizeUrl({
    authorizeUrl,
    app: SSO_APP_ID,
    state,
    codeChallenge: createCodeChallenge(verifier)
  });
  await shell.openExternal(url);
  await broadcast();
};

/** 退出登录：清除本地账户。 */
export const logoutSso = async (): Promise<AuthState> => {
  pending = undefined;
  lastError = null;
  await clearAccount();
  const state = await currentState();
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IPC_CHANNELS.authChanged, state);
  }
  return state;
};

/**
 * 处理自定义协议回调；非 SSO 回调直接忽略。
 * state 不匹配、超时或授权被拒时记录错误并广播。
 */
export const handleSsoCallback = async (rawUrl: string): Promise<void> => {
  if (!isSsoCallbackUrl(rawUrl)) return;
  const callback = parseSsoCallback(rawUrl);

  // 非本次发起的回调（无 pending）忽略
  if (!pending) return;
  if (
    !callback.state ||
    callback.state !== pending.state ||
    Date.now() - pending.createdAt > PENDING_TTL_MS
  ) {
    pending = undefined;
    lastError = 'failed';
    await broadcast();
    return;
  }

  const { verifier } = pending;
  pending = undefined;

  if (callback.error) {
    lastError = 'denied';
    await broadcast();
    return;
  }
  if (!callback.code) {
    lastError = 'failed';
    await broadcast();
    return;
  }

  try {
    const account = await exchangeCode(callback.code, verifier);
    await saveAccount(account);
    lastError = null;
  } catch {
    lastError = 'failed';
  }
  await broadcast();
};
