/**
 * 更新检查：读取安装包目录的列表，挑出当前平台最高版本，与本地版本比对。
 * 纯逻辑函数与网络编排分离，便于单元测试。
 */

import { gt, valid } from 'semver';
import type { UpdateCheckResult } from '@shared/ipc/contracts';
import desktopPackage from '../../../../package.json';
import { buildDownloadUrl, fetchReleaseListing, type ReleaseEntry } from './release-directory';

/** 当前应用版本，取打包版本号（与应用“关于”一致）。 */
export const getCurrentVersion = (): string => desktopPackage.version;

/**
 * 平台/架构映射到安装包名称里的平台键，如 darwin+arm64 → mac-arm64。
 * 不支持或未知组合返回 undefined。
 */
export const resolveDownloadKey = (platform: string, arch: string): string | undefined => {
  const os = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : undefined;
  if (!os) return undefined;
  const cpu = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x64' : undefined;
  if (!cpu) return undefined;
  return `${os}-${cpu}`;
};

/** 当前平台首选的安装包扩展名。 */
export const preferredExtension = (platform: string): string | undefined =>
  platform === 'darwin' ? 'dmg' : platform === 'win32' ? 'exe' : undefined;

/** 从条目中选出最高版本；忽略无法解析的版本号。 */
export const selectLatestEntry = (entries: ReleaseEntry[]): ReleaseEntry | undefined => {
  let latest: ReleaseEntry | undefined;
  for (const entry of entries) {
    if (!valid(entry.version)) continue;
    if (!latest || gt(entry.version, latest.version)) latest = entry;
  }
  return latest;
};

/** 在指定版本下选出下载项：优先当前平台首选扩展名，否则取第一条。 */
export const pickReleaseEntry = (
  entries: ReleaseEntry[],
  version: string,
  platform: string
): ReleaseEntry | undefined => {
  const sameVersion = entries.filter((entry) => entry.version === version);
  if (!sameVersion.length) return undefined;
  const preferred = preferredExtension(platform);
  return (
    (preferred ? sameVersion.find((entry) => entry.ext === preferred) : undefined) ?? sameVersion[0]
  );
};

/**
 * 比较版本判断是否有更新；任一版本无法解析时返回 false，避免误报。
 */
export const isUpdateAvailable = (currentVersion: string, latestVersion: string): boolean => {
  const current = valid(currentVersion);
  const latest = valid(latestVersion);
  if (!current || !latest) return false;
  return gt(latest, current);
};

/**
 * 执行一次更新检查：拉取目录列表，只按当前平台定位最高版本并比对。
 * 目录为空（多半是未开启目录索引）时抛出异常，由调用方转为可展示错误；
 * 当前平台无安装包时返回“无可更新”，不误报也不给出其它平台的地址。
 */
export const checkForUpdate = async (): Promise<UpdateCheckResult> => {
  const currentVersion = getCurrentVersion();
  const entries = await fetchReleaseListing();
  if (!entries.length) throw new Error('Release directory is empty');

  const key = resolveDownloadKey(process.platform, process.arch);
  const platformEntries = key ? entries.filter((entry) => entry.key === key) : [];
  const latest = selectLatestEntry(platformEntries);
  if (!key || !latest) {
    return { updateAvailable: false, currentVersion, latestVersion: currentVersion };
  }

  // 同一版本可能同时有 dmg/zip 或 exe/zip，按当前平台偏好选一个
  const target = pickReleaseEntry(platformEntries, latest.version, process.platform) ?? latest;
  return {
    updateAvailable: isUpdateAvailable(currentVersion, latest.version),
    currentVersion,
    latestVersion: latest.version,
    downloadUrl: buildDownloadUrl(target.filename)
  };
};
