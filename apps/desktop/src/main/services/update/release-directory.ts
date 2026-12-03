/**
 * 发布目录：直接读取安装包所在目录的列表，解析出各安装包的版本与平台。
 * 依赖服务器对 /release/ 开启目录索引（见 RELEASE.md），不维护单独的清单文件。
 */

import { assertPublicUrl } from '@nexus/runtime-utils';

/** 安装包目录地址；对外可访问的 /release/。 */
export const RELEASE_DIRECTORY_URL = 'https://www.so-better.cn/release/';

/** 目录列表体积上限，避免异常响应撑爆内存。 */
const MAX_LISTING_BYTES = 256 * 1024;
/** 目录列表请求超时。 */
const FETCH_TIMEOUT_MS = 10_000;

/** 安装包命名：Nexus-<version>-<os>-<arch>.<ext>，如 Nexus-0.0.2-mac-arm64.dmg。 */
const INSTALLER_PATTERN = /Nexus-(\d[0-9A-Za-z.+-]*)-([a-z0-9]+-[a-z0-9]+)\.([A-Za-z0-9]+)/g;

/** 一条安装包记录：版本、平台键、扩展名与文件名。 */
export interface ReleaseEntry {
  version: string;
  key: string;
  ext: string;
  filename: string;
}

/**
 * 从目录列表文本（HTML/JSON 均可）中解析安装包条目；重复与非安装包链接忽略。
 */
export const parseReleaseEntries = (text: string): ReleaseEntry[] => {
  const entries: ReleaseEntry[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(INSTALLER_PATTERN)) {
    const [filename, version, key, ext] = match;
    if (!filename || !version || !key || !ext) continue;
    if (seen.has(filename)) continue;
    seen.add(filename);
    entries.push({ version, key, ext: ext.toLowerCase(), filename });
  }
  return entries;
};

/** 用文件名拼出安装包下载地址。 */
export const buildDownloadUrl = (filename: string): string =>
  new URL(filename, RELEASE_DIRECTORY_URL).toString();

/**
 * 拉取发布目录列表；URL 经 SSRF 校验，限制响应大小与超时。
 * 网络或解析失败时抛出异常，由调用方转为可展示错误。
 */
export const fetchReleaseListing = async (
  url: string = RELEASE_DIRECTORY_URL
): Promise<ReleaseEntry[]> => {
  const safeUrl = await assertPublicUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // 不接受重定向，避免被引到非预期地址
    const response = await fetch(safeUrl, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error(`Release listing request failed: HTTP ${response.status}`);
    // 先看声明长度拦掉超大响应，再在读取后按实际长度兜底
    const declaredLength = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(declaredLength) && declaredLength > MAX_LISTING_BYTES) {
      throw new Error('Release listing is too large');
    }
    const text = await response.text();
    if (text.length > MAX_LISTING_BYTES) throw new Error('Release listing is too large');
    return parseReleaseEntries(text);
  } finally {
    clearTimeout(timer);
  }
};
