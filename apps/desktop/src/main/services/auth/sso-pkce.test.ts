/**
 * SSO PKCE 与回调解析纯逻辑测试。
 */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildAuthorizeUrl,
  createCodeChallenge,
  createCodeVerifier,
  isAuthorizationExpired,
  isSsoCallbackUrl,
  parseSsoCallback
} from './sso-pkce';

describe('createCodeVerifier', () => {
  it('produces a base64url verifier within 43-128 chars', () => {
    const verifier = createCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('createCodeChallenge', () => {
  it('matches base64url(sha256(verifier))', () => {
    const verifier = 'test-verifier-abcdefghijklmnopqrstuvwxyz-0123456789';
    const expected = createHash('sha256').update(verifier).digest('base64url');
    expect(createCodeChallenge(verifier)).toBe(expected);
    expect(createCodeChallenge(verifier)).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('buildAuthorizeUrl', () => {
  it('builds the authorize URL with PKCE params', () => {
    const url = new URL(
      buildAuthorizeUrl({
        authorizeUrl: 'https://www.so-better.cn/sso/authorize',
        app: 'nexus',
        state: 'abc',
        codeChallenge: 'challenge'
      })
    );
    expect(url.origin + url.pathname).toBe('https://www.so-better.cn/sso/authorize');
    expect(url.searchParams.get('app')).toBe('nexus');
    expect(url.searchParams.get('state')).toBe('abc');
    expect(url.searchParams.get('code_challenge')).toBe('challenge');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });
});

describe('isSsoCallbackUrl', () => {
  it('accepts nexus://sso/callback and rejects others', () => {
    expect(isSsoCallbackUrl('nexus://sso/callback?code=x&state=y')).toBe(true);
    expect(isSsoCallbackUrl('nexus://sso/callback/')).toBe(true);
    expect(isSsoCallbackUrl('nexus://other/callback')).toBe(false);
    expect(isSsoCallbackUrl('https://www.so-better.cn/sso/callback')).toBe(false);
    expect(isSsoCallbackUrl('not a url')).toBe(false);
  });
});

describe('parseSsoCallback', () => {
  it('parses code and state on success', () => {
    expect(parseSsoCallback('nexus://sso/callback?code=abc&state=xyz')).toEqual({
      code: 'abc',
      state: 'xyz'
    });
  });

  it('parses error and state on denial', () => {
    expect(parseSsoCallback('nexus://sso/callback?error=access_denied&state=xyz')).toEqual({
      error: 'access_denied',
      state: 'xyz'
    });
  });
});

describe('isAuthorizationExpired', () => {
  it('treats past or invalid times as expired', () => {
    expect(isAuthorizationExpired(1000, 2000)).toBe(true);
    expect(isAuthorizationExpired(2000, 2000)).toBe(true);
    expect(isAuthorizationExpired(3000, 2000)).toBe(false);
    expect(isAuthorizationExpired(Number.NaN, 2000)).toBe(true);
  });
});
