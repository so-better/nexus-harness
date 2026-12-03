/**
 * so-better 统一登录的 PKCE 与回调解析：纯逻辑，便于单元测试。
 * 参考资料：so-better《第三方应用接入统一登录》第 7 节「纯客户端（PKCE）」。
 */

import { createHash, randomBytes } from 'node:crypto';

/** 本地回调地址；需与 so-better 后台配置的回调地址一致。 */
export const SSO_CALLBACK_URL = 'nexus://sso/callback';

/** 生成 PKCE code_verifier：base64url，32 字节约 43 位，符合 43~128 位要求。 */
export const createCodeVerifier = (byteLength = 32): string =>
  randomBytes(byteLength).toString('base64url');

/** 计算 S256 code_challenge：base64url(sha256(verifier))。 */
export const createCodeChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

/** 生成随机 state，用于关联并防回调伪造。 */
export const createState = (byteLength = 16): string =>
  randomBytes(byteLength).toString('base64url');

/**
 * 构建 so-better 授权页地址；回调地址由后台固定维护，不在 URL 中传入。
 */
export const buildAuthorizeUrl = (options: {
  authorizeUrl: string;
  app: string;
  state: string;
  codeChallenge: string;
}): string => {
  const url = new URL(options.authorizeUrl);
  url.searchParams.set('app', options.app);
  url.searchParams.set('state', options.state);
  url.searchParams.set('code_challenge', options.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
};

/** 回调解析结果：成功带 code+state，被拒带 error+state。 */
export interface SsoCallback {
  code?: string;
  error?: string;
  state?: string;
}

/** 判断是否为 so-better SSO 回调地址（nexus://sso/callback）。 */
export const isSsoCallbackUrl = (raw: string): boolean => {
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'nexus:' &&
      url.hostname === 'sso' &&
      url.pathname.replace(/\/+$/, '') === '/callback'
    );
  } catch {
    return false;
  }
};

/** 解析回调 URL 中的 code / error / state。 */
export const parseSsoCallback = (raw: string): SsoCallback => {
  const url = new URL(raw);
  const result: SsoCallback = {};
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const state = url.searchParams.get('state');
  if (code) result.code = code;
  if (error) result.error = error;
  if (state) result.state = state;
  return result;
};

/** 授权是否已过期（到达 expire_time）。 */
export const isAuthorizationExpired = (expireTime: number, now = Date.now()): boolean =>
  !Number.isFinite(expireTime) || expireTime <= now;
