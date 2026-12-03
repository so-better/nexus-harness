/**
 * 更新检查纯逻辑测试：目录解析、平台键映射、版本选择与比较。
 */

import { describe, expect, it } from 'vitest';
import {
  isUpdateAvailable,
  pickReleaseEntry,
  resolveDownloadKey,
  selectLatestEntry
} from './update-checker';
import { buildDownloadUrl, parseReleaseEntries } from './release-directory';

describe('parseReleaseEntries', () => {
  it('extracts installers from a directory listing and ignores other links', () => {
    const html = `
      <a href="../">../</a>
      <a href="Nexus-0.0.2-mac-arm64.dmg">Nexus-0.0.2-mac-arm64.dmg</a>
      <a href="Nexus-0.0.2-mac-arm64.zip">Nexus-0.0.2-mac-arm64.zip</a>
      <a href="Nexus-0.0.2-win-x64.exe">Nexus-0.0.2-win-x64.exe</a>
      <a href="latest.json">latest.json</a>
    `;
    expect(parseReleaseEntries(html)).toEqual([
      { version: '0.0.2', key: 'mac-arm64', ext: 'dmg', filename: 'Nexus-0.0.2-mac-arm64.dmg' },
      { version: '0.0.2', key: 'mac-arm64', ext: 'zip', filename: 'Nexus-0.0.2-mac-arm64.zip' },
      { version: '0.0.2', key: 'win-x64', ext: 'exe', filename: 'Nexus-0.0.2-win-x64.exe' }
    ]);
  });

  it('deduplicates repeated filenames', () => {
    const text = 'Nexus-0.0.3-mac-arm64.dmg and Nexus-0.0.3-mac-arm64.dmg again';
    expect(parseReleaseEntries(text)).toHaveLength(1);
  });
});

describe('buildDownloadUrl', () => {
  it('resolves a filename against the release directory', () => {
    expect(buildDownloadUrl('Nexus-0.0.2-mac-arm64.dmg')).toBe(
      'https://www.so-better.cn/release/Nexus-0.0.2-mac-arm64.dmg'
    );
  });
});

describe('resolveDownloadKey', () => {
  it('maps supported platform/arch combinations', () => {
    expect(resolveDownloadKey('darwin', 'arm64')).toBe('mac-arm64');
    expect(resolveDownloadKey('darwin', 'x64')).toBe('mac-x64');
    expect(resolveDownloadKey('win32', 'x64')).toBe('win-x64');
  });

  it('returns undefined for unsupported platforms or archs', () => {
    expect(resolveDownloadKey('linux', 'x64')).toBeUndefined();
    expect(resolveDownloadKey('darwin', 'ia32')).toBeUndefined();
  });
});

describe('selectLatestEntry', () => {
  it('picks the highest parseable version', () => {
    const entries = parseReleaseEntries(
      'Nexus-0.0.2-mac-arm64.dmg Nexus-0.0.10-mac-arm64.dmg Nexus-0.0.9-mac-arm64.dmg'
    );
    expect(selectLatestEntry(entries)?.version).toBe('0.0.10');
  });

  it('returns undefined when nothing parses', () => {
    expect(selectLatestEntry([])).toBeUndefined();
  });
});

describe('pickReleaseEntry', () => {
  const entries = parseReleaseEntries(
    'Nexus-0.0.2-mac-arm64.dmg Nexus-0.0.2-mac-arm64.zip Nexus-0.0.2-win-x64.exe Nexus-0.0.2-win-x64.zip'
  );

  it('prefers dmg on macOS and exe on Windows', () => {
    expect(pickReleaseEntry(entries, '0.0.2', 'darwin')?.ext).toBe('dmg');
    expect(pickReleaseEntry(entries, '0.0.2', 'win32')?.ext).toBe('exe');
  });
});

describe('isUpdateAvailable', () => {
  it('detects newer versions', () => {
    expect(isUpdateAvailable('0.0.1', '0.0.2')).toBe(true);
    expect(isUpdateAvailable('0.0.1', '0.1.0')).toBe(true);
  });

  it('treats equal or older versions as no update', () => {
    expect(isUpdateAvailable('0.0.2', '0.0.2')).toBe(false);
    expect(isUpdateAvailable('0.0.2', '0.0.1')).toBe(false);
  });

  it('ignores unparseable versions instead of false positives', () => {
    expect(isUpdateAvailable('0.0.1', 'latest')).toBe(false);
    expect(isUpdateAvailable('dev', '0.0.2')).toBe(false);
  });
});
