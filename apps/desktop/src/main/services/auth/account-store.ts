/**
 * 登录账户本地存储：保存 so-better 用户资料、令牌与授权到期时间到 userData/account.json。
 * 令牌属于敏感凭据，优先用系统安全存储（safeStorage）整体加密；不可用时降级明文。
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { ssoAccountSchema, type SsoAccount } from '@shared/ipc/contracts';
import { getAppDataPaths } from '../storage/paths';

const accountFileName = 'account.json';

const accountPath = (directory?: string): string =>
  join(directory ?? getAppDataPaths().root, accountFileName);

/** 账户加密可用时返回 true。 */
const canEncrypt = (): boolean => safeStorage?.isEncryptionAvailable?.() === true;

/** 序列化账户：可用安全存储时整体加密为 base64，否则明文。 */
const encodeAccount = (account: SsoAccount): string => {
  const payload = JSON.stringify(account);
  if (!canEncrypt()) return payload;
  return JSON.stringify({ enc: safeStorage.encryptString(payload).toString('base64') });
};

/** 反序列化账户；解密失败或格式无效时返回 null。 */
const decodeAccount = (raw: string): SsoAccount | null => {
  try {
    const parsed: unknown = JSON.parse(raw);
    let data: unknown = parsed;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { enc?: unknown }).enc === 'string'
    ) {
      if (!canEncrypt()) return null;
      const decrypted = safeStorage.decryptString(
        Buffer.from((parsed as { enc: string }).enc, 'base64')
      );
      data = JSON.parse(decrypted);
    }
    const result = ssoAccountSchema.safeParse(data);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
};

/** 读取本地账户；文件缺失或内容无效时返回 null。 */
export const loadAccount = async (directory?: string): Promise<SsoAccount | null> => {
  try {
    const raw = await readFile(accountPath(directory), 'utf8');
    return decodeAccount(raw);
  } catch {
    return null;
  }
};

/** 保存账户到本地。 */
export const saveAccount = async (account: SsoAccount, directory?: string): Promise<void> => {
  await mkdir(directory ?? getAppDataPaths().root, { recursive: true });
  await writeFile(accountPath(directory), `${encodeAccount(account)}\n`, 'utf8');
};

/** 清除本地账户。 */
export const clearAccount = async (directory?: string): Promise<void> => {
  await rm(accountPath(directory), { force: true });
};
