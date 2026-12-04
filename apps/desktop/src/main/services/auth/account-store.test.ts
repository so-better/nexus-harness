/**
 * 登录账户存储测试：保存、读取、非法内容回退与清除，覆盖加密与明文两条路径。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ encrypted: false }));

vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => env.encrypted,
    encryptStringAsync: async (value: string) => Buffer.from(`enc:${value}`),
    decryptStringAsync: async (value: Buffer) => ({
      shouldReEncrypt: false,
      result: value.toString().replace(/^enc:/, '')
    })
  }
}));

import { clearAccount, loadAccount, saveAccount } from './account-store';

const account = {
  user: { id: 10001, email: 'user@example.com', nickname: '张三', avatar: 'https://x/a.png' },
  token: 'sso-token',
  expireTime: 1790000000000
};

describe('account store', () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'nexus-account-'));
    env.encrypted = false;
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('returns null when no account exists', async () => {
    await expect(loadAccount(directory)).resolves.toBeNull();
  });

  it('round-trips an account as plain text when encryption is unavailable', async () => {
    await saveAccount(account, directory);
    await expect(loadAccount(directory)).resolves.toEqual(account);
  });

  it('round-trips an account through safe storage when available', async () => {
    env.encrypted = true;
    await saveAccount(account, directory);
    await expect(loadAccount(directory)).resolves.toEqual(account);
  });

  it('returns null when the account is encrypted but encryption is unavailable', async () => {
    env.encrypted = true;
    await saveAccount(account, directory);
    env.encrypted = false;
    await expect(loadAccount(directory)).resolves.toBeNull();
  });

  it('returns null for malformed content', async () => {
    await writeFile(join(directory, 'account.json'), 'not json', 'utf8');
    await expect(loadAccount(directory)).resolves.toBeNull();
  });

  it('clears an account', async () => {
    await saveAccount(account, directory);
    await clearAccount(directory);
    await expect(loadAccount(directory)).resolves.toBeNull();
  });
});
