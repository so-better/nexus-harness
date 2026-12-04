/**
 * 统一登录服务测试：发起授权、回调兑换、state 校验、拒绝与退出登录。
 * 通过 mock electron 与 fetch 覆盖成功与失败路径。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  userDataDir: '',
  openExternal: vi.fn()
}));

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => harness.userDataDir },
  BrowserWindow: { getAllWindows: () => [] },
  shell: { openExternal: harness.openExternal },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => false,
    encryptStringAsync: async (value: string) => Buffer.from(value),
    decryptStringAsync: async (value: Buffer) => ({
      shouldReEncrypt: false,
      result: value.toString()
    })
  }
}));

const successResponse = (expireTime: number) => ({
  code: 200,
  data: {
    token: 'sso-token',
    expire_time: expireTime,
    user: {
      id: 10001,
      email: 'user@example.com',
      nickname: '张三',
      avatar: '/s/files/avatar/a.png'
    }
  }
});

/** 用固定响应替换全局 fetch。 */
const stubFetch = (payload: unknown): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }))
  );
};

/** 取出 startSsoLogin 打开授权页时携带的 state。 */
const openedState = (): string =>
  new URL(harness.openExternal.mock.calls[0]?.[0] as string).searchParams.get('state') ?? '';

describe('sso service', () => {
  let directory = '';

  beforeEach(async () => {
    vi.resetModules();
    vi.unstubAllGlobals();
    directory = await mkdtemp(join(tmpdir(), 'nexus-sso-'));
    harness.userDataDir = directory;
    harness.openExternal.mockClear();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  });

  it('opens the authorize URL with PKCE and stores the account on success', async () => {
    stubFetch(successResponse(Date.now() + 60_000));
    const sso = await import('./sso-service');
    await sso.startSsoLogin();

    const authorizeUrl = new URL(harness.openExternal.mock.calls[0]?.[0] as string);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe('http://localhost:8080/sso/authorize');
    expect(authorizeUrl.searchParams.get('app')).toBe('nexus');
    expect(authorizeUrl.searchParams.get('code_challenge')).toBeTruthy();
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256');

    await sso.handleSsoCallback(
      `nexus://sso/callback?code=abc&state=${authorizeUrl.searchParams.get('state')}`
    );

    const result = await sso.getSsoState();
    expect(result.user?.id).toBe(10001);
    // 相对头像路径补全为绝对地址
    expect(result.user?.avatar).toBe('http://localhost:3070/s/files/avatar/a.png');
    expect(result.error).toBeNull();
  });

  it('ignores a callback whose state does not match', async () => {
    const sso = await import('./sso-service');
    await sso.startSsoLogin();
    await sso.handleSsoCallback('nexus://sso/callback?code=abc&state=wrong');

    const result = await sso.getSsoState();
    expect(result.user).toBeNull();
    expect(result.error).toBe('failed');
  });

  it('reports a denied authorization', async () => {
    const sso = await import('./sso-service');
    await sso.startSsoLogin();
    await sso.handleSsoCallback(`nexus://sso/callback?error=access_denied&state=${openedState()}`);

    expect((await sso.getSsoState()).error).toBe('denied');
  });

  it('clears the account on logout', async () => {
    stubFetch(successResponse(Date.now() + 60_000));
    const sso = await import('./sso-service');
    await sso.startSsoLogin();
    await sso.handleSsoCallback(`nexus://sso/callback?code=abc&state=${openedState()}`);
    expect((await sso.getSsoState()).user).not.toBeNull();

    await sso.logoutSso();
    expect((await sso.getSsoState()).user).toBeNull();
  });
});
