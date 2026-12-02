/**
 * MCP 配置测试：标准 mcpServers 读取、保存与逐 Server 测试结果。
 */

import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  McpService,
  extractCorruptedNpxCacheDir,
  healCorruptedNpxCache,
  mcpToolAlias
} from './mcp-service';

describe('McpService config', () => {
  let root = '';
  let service: McpService;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nexus-mcp-'));
    service = new McpService(root);
  });

  afterEach(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });

  it('reads standard mcpServers configs', async () => {
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          demo: { command: 'node', args: ['server.js'], enabled: true },
          remote: { url: 'https://example.com/mcp', enabled: true }
        }
      })
    );
    const configs = await service.listConfigs();
    expect(configs.find((config) => config.id === 'demo')?.transport).toBe('stdio');
    expect(configs.find((config) => config.id === 'remote')?.transport).toBe('http');
  });

  it('saves raw JSON and reports invalid servers independently', async () => {
    await service.saveRaw(
      JSON.stringify({ mcpServers: { demo: { command: 'node', args: [], enabled: true } } })
    );
    const raw = await service.readRaw();
    expect(raw).toContain('"demo"');

    const result = await service.testRaw(
      JSON.stringify({ mcpServers: { broken: { command: 42 } } })
    );
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({ id: 'broken', ok: false });
  });

  it('defaults enabled to true when saving a config without it', async () => {
    await service.saveRaw(
      JSON.stringify({ mcpServers: { demo: { command: 'node', args: ['server.js'] } } })
    );
    const raw = JSON.parse((await service.readRaw()) ?? '{}') as {
      mcpServers: Record<string, { enabled?: boolean }>;
    };
    expect(raw.mcpServers['demo']?.enabled).toBe(true);
  });

  it('does not load disabled servers into the Agent tools', async () => {
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        mcpServers: { disabled: { command: 'missing-command', enabled: false } }
      })
    );
    await expect(service.listTools()).resolves.toEqual([]);
  });

  it('marks disabled servers as skipped during testing', async () => {
    const result = await service.testRaw(
      JSON.stringify({ mcpServers: { disabled: { command: 'missing-command', enabled: false } } })
    );
    expect(result.results[0]).toMatchObject({ id: 'disabled', ok: true, skipped: true });
  });

  it('reports disabled servers in status without connecting', async () => {
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({ mcpServers: { disabled: { command: 'missing-command', enabled: false } } })
    );
    await expect(service.getStatus()).resolves.toEqual([
      { id: 'disabled', enabled: false, connected: false, tools: 0 }
    ]);
  });

  it('persists startup errors across service instances', async () => {
    await writeFile(
      join(root, 'mcp.json'),
      JSON.stringify({
        mcpServers: {
          broken: { command: 'definitely-not-a-nexus-mcp-command', args: [], enabled: true }
        }
      })
    );
    const first = new McpService(root);
    await first.listTools();
    await first.dispose();

    const second = new McpService(root);
    const status = await second.getStatus();
    expect(status[0]).toMatchObject({ id: 'broken', enabled: true, connected: false });
    expect(status[0]?.error).toContain('ENOENT');
  }, 20_000);

  it('sanitizes MCP tool names to provider-safe aliases', () => {
    expect(mcpToolAlias('filesystem', 'read.file')).toBe('mcp_filesystem_read_file');
    expect(mcpToolAlias('server.with.dot', 'tool:name')).toBe('mcp_server_with_dot_tool_name');
    expect(mcpToolAlias('server', 'x'.repeat(80))).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });
});

describe('McpService npx cache recovery', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nexus-npx-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('extracts the corrupted npx cache dir from npm ENOENT errors', () => {
    const message =
      'npm error path /Users/x/.npm/_npx/096c425e3a4cd48f/package.json\nnpm error code ENOENT';
    expect(extractCorruptedNpxCacheDir(message)).toBe('/Users/x/.npm/_npx/096c425e3a4cd48f');
  });

  it('returns undefined when the error is unrelated to the npx cache', () => {
    expect(extractCorruptedNpxCacheDir('MCP error -32000: Connection closed')).toBeUndefined();
  });

  it('extracts Windows absolute npx cache paths', () => {
    const message = "open 'C:\\Users\\x\\.npm\\_npx\\096c425e3a4cd48f\\package.json'";
    expect(extractCorruptedNpxCacheDir(message)).toBe('C:\\Users\\x\\.npm\\_npx\\096c425e3a4cd48f');
  });

  it('ignores relative cache paths to avoid deleting the wrong directory', async () => {
    await expect(
      healCorruptedNpxCache('open "_npx/096c425e3a4cd48f/package.json"')
    ).resolves.toBeUndefined();
  });

  it('removes the corrupted npx cache dir so npx can reinstall', async () => {
    const dir = join(root, '_npx', '096c425e3a4cd48f');
    await mkdir(join(dir, 'node_modules'), { recursive: true });
    const message = `Could not read package.json: ENOENT: no such file or directory, open '${dir}/package.json'`;

    await expect(healCorruptedNpxCache(message)).resolves.toBe(dir);
    await expect(access(dir)).rejects.toThrow();
  });
});
