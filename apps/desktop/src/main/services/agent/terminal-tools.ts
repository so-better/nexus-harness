/**
 * 终端工具：读取/更新终端配置，以及新建、列出和关闭终端。
 */
import { realpath, stat } from 'node:fs/promises';
import { sep } from 'node:path';
import { z } from 'zod';
import { detectDangerousCommand, isBareShellName } from '@nexus/runtime-utils';
import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import {
  terminalSettingsSchema,
  type TerminalSessionPublic,
  type TerminalSettings
} from '@shared/ipc/contracts';
import { terminalService } from '../terminal/terminal-service';
import { openSystemTerminal } from '../terminal/open-system-terminal';
import { loadTerminalSettings } from '../settings/terminal-settings';
import { applyTerminalSettings } from '../settings/terminal-settings-service';

export interface TerminalToolOptions {
  sessionId: string;
  ownerId?: number;
  rootPaths?: readonly string[];
  settingsDir?: string;
  signal?: AbortSignal;
}

const getSettingsSchema = z.object({}).strict();
const updateSettingsSchema = terminalSettingsSchema
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one setting is required'
  });
const listSchema = z.object({}).strict();
const createSchema = z
  .object({
    cwd: z.string().min(1).optional(),
    cols: z.number().int().min(2).max(500).optional(),
    rows: z.number().int().min(1).max(300).optional()
  })
  .strict();
const closeSchema = z.object({ terminalId: z.string().min(1) }).strict();
const openSystemTerminalSchema = z
  .object({
    cwd: z.string().min(1).optional(),
    command: z.string().min(1).max(10_000).optional()
  })
  .strict();
const readSchema = z
  .object({
    terminalId: z.string().min(1),
    tailBytes: z.number().int().min(100).max(20_000).optional()
  })
  .strict();
const waitSchema = z
  .object({
    terminalId: z.string().min(1),
    pattern: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(100).max(120_000).optional()
  })
  .strict();
const requestAccessSchema = z.object({ terminalId: z.string().min(1) }).strict();
const writeSchema = z
  .object({
    terminalId: z.string().min(1),
    data: z.string().max(10_000).optional(),
    submit: z.boolean().optional(),
    key: z
      .enum(['enter', 'ctrl-c', 'tab', 'escape', 'up', 'down', 'left', 'right', 'backspace'])
      .optional()
  })
  .strict()
  .refine((value) => Boolean(value.data) || Boolean(value.key), {
    message: 'At least data or key is required'
  });

const pendingInput = new Map<string, string>();

const pendingKey = (terminal: TerminalSessionPublic): string => `${terminal.id}:${terminal.pid}`;

const clearPendingInput = (terminalId: string): void => {
  const prefix = `${terminalId}:`;
  for (const key of pendingInput.keys()) {
    if (key.startsWith(prefix)) pendingInput.delete(key);
  }
};

const keys: Record<string, string> = {
  enter: '\r',
  'ctrl-c': '\u0003',
  tab: '\t',
  escape: '\u001b',
  up: '\u001b[A',
  down: '\u001b[B',
  right: '\u001b[C',
  left: '\u001b[D',
  backspace: '\u007f'
};

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  requiresApproval: boolean
): AgentToolDefinition => ({
  name,
  description,
  permission: requiresApproval ? 'write' : 'read',
  requiresApproval,
  inputSchema: { type: 'object', properties, required, additionalProperties: false }
});

export const terminalToolDefinitions: AgentToolDefinition[] = [
  tool(
    'terminal_get_settings',
    'Read terminal shell, font size, scrollback, and interaction settings.',
    {},
    [],
    false
  ),
  tool(
    'terminal_update_settings',
    'Update terminal settings; pass only the fields to change; set shell to null to use auto-detection.',
    {
      shell: { type: ['string', 'null'] },
      fontSize: { type: 'number', minimum: 9, maximum: 32 },
      scrollback: { type: 'number', minimum: 1000, maximum: 100000 },
      copyOnSelect: { type: 'boolean' },
      webgl: { type: 'boolean' }
    },
    [],
    true
  ),
  tool('terminal_list', 'List the terminals in the current session.', {}, [], false),
  tool(
    'terminal_create',
    'Create an interactive terminal; defaults to the current workspace directory; cwd must be inside an authorized workspace.',
    {
      cwd: { type: 'string' },
      cols: { type: 'number' },
      rows: { type: 'number' }
    },
    [],
    true
  ),
  tool(
    'terminal_request_access',
    'Request user authorization for the AI to read and write the current session user terminal; triggers an approval.',
    { terminalId: { type: 'string' } },
    ['terminalId'],
    true
  ),
  tool(
    'terminal_read',
    'Read the tail output and running status of a terminal.',
    {
      terminalId: { type: 'string' },
      tailBytes: { type: 'number' }
    },
    ['terminalId'],
    false
  ),
  tool(
    'terminal_wait',
    'Wait until a terminal produces matching output or exits; without pattern, wait until it ends.',
    {
      terminalId: { type: 'string' },
      pattern: { type: 'string' },
      timeoutMs: { type: 'number' }
    },
    ['terminalId'],
    false
  ),
  tool(
    'terminal_write',
    'Write text or keys to a terminal; can target the session user terminal or an AI terminal; requires approval.',
    {
      terminalId: { type: 'string' },
      data: { type: 'string' },
      submit: { type: 'boolean' },
      key: {
        type: 'string',
        enum: ['enter', 'ctrl-c', 'tab', 'escape', 'up', 'down', 'left', 'right', 'backspace']
      }
    },
    ['terminalId'],
    true
  ),
  tool(
    'terminal_close',
    'Close a terminal and kill its process group.',
    { terminalId: { type: 'string' } },
    ['terminalId'],
    true
  ),
  {
    name: 'open_system_terminal',
    description:
      'Open an authorized directory in the system terminal (macOS Terminal / Windows Command Prompt) with an optional command; does not capture output; use only when the user explicitly asks.',
    permission: 'execute',
    requiresApproval: true,
    inputSchema: {
      type: 'object',
      properties: { cwd: { type: 'string' }, command: { type: 'string' } },
      additionalProperties: false
    }
  }
];

const success = (value: unknown): ToolExecutionResult => ({
  ok: true,
  output: JSON.stringify(value)
});

const failure = (code: string, message: string): ToolExecutionResult => ({
  ok: false,
  output: '',
  error: { code, message }
});

const resolveDefaultCwd = async (
  rootPaths: readonly string[] = []
): Promise<string | undefined> => {
  for (const root of rootPaths) {
    try {
      if ((await stat(root)).isDirectory()) return root;
    } catch {
      // 跳过失效或文件类型的 root，继续寻找目录 root
    }
  }
  return undefined;
};

const isInside = (root: string, target: string): boolean =>
  target === root || target.startsWith(`${root}${sep}`);

const resolveAuthorizedCwd = async (
  cwd: string,
  rootPaths: readonly string[] = []
): Promise<{ cwd: string } | { error: string }> => {
  try {
    const resolved = await realpath(cwd);
    if (!(await stat(resolved)).isDirectory())
      return { error: 'Terminal directory does not exist or is not a directory' };
    const roots = (
      await Promise.all(
        rootPaths.map(async (root) => {
          try {
            const real = await realpath(root);
            return (await stat(real)).isDirectory() ? real : undefined;
          } catch {
            return undefined;
          }
        })
      )
    ).filter((root): root is string => Boolean(root));
    if (!roots.some((root) => isInside(root, resolved))) {
      return { error: 'Terminal directory is not inside an authorized workspace' };
    }
    return { cwd: resolved };
  } catch {
    return { error: 'Terminal directory does not exist or is not a directory' };
  }
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const listForSession = (options: TerminalToolOptions): TerminalSessionPublic[] =>
  terminalService
    .list(options.ownerId)
    .filter((terminal) => terminal.sessionId === options.sessionId);

const isTerminalVisible = (
  options: TerminalToolOptions,
  terminal: TerminalSessionPublic
): boolean =>
  terminal.sessionId === options.sessionId &&
  (options.ownerId === undefined || terminalService.isOwnedBy(terminal.id, options.ownerId));

const isAiAccessGranted = (terminal: TerminalSessionPublic): boolean =>
  terminal.source === 'ai' || terminal.aiAccess === true;

const accessDenied = (): ToolExecutionResult =>
  failure(
    'TERMINAL_ACCESS_DENIED',
    'The AI has not been granted access to this terminal. Ask the AI to request terminal access, or right-click the terminal tab and choose "Allow AI access", then retry.'
  );

/**
 * 执行终端工具；终端操作始终绑定当前会话与发起窗口。
 */
export const executeTerminalTool = async (
  name: string,
  input: unknown,
  options: TerminalToolOptions
): Promise<ToolExecutionResult> => {
  if (name === 'terminal_get_settings') {
    if (!getSettingsSchema.safeParse(input).success) {
      return failure('TERMINAL_INVALID_INPUT', 'Invalid arguments');
    }
    return success(await loadTerminalSettings(options.settingsDir));
  }

  if (name === 'terminal_list') {
    if (!listSchema.safeParse(input).success) {
      return failure('TERMINAL_INVALID_INPUT', 'Invalid arguments');
    }
    return success({ terminals: listForSession(options) });
  }

  if (name === 'open_system_terminal') {
    const parsed = openSystemTerminalSchema.safeParse(input);
    if (!parsed.success) {
      return failure('TERMINAL_INVALID_INPUT', 'Invalid system terminal arguments');
    }
    const requested = parsed.data.cwd ?? (await resolveDefaultCwd(options.rootPaths));
    if (!requested) {
      return failure(
        'TERMINAL_WORKSPACE_REQUIRED',
        'Select a workspace before opening the system terminal'
      );
    }
    const cwdResult = await resolveAuthorizedCwd(requested, options.rootPaths);
    if ('error' in cwdResult) return failure('TERMINAL_INVALID_CWD', cwdResult.error);
    if (parsed.data.command) {
      const danger = detectDangerousCommand(parsed.data.command);
      if (danger) return failure('COMMAND_BLOCKED', danger);
    }
    try {
      await openSystemTerminal({
        cwd: cwdResult.cwd,
        ...(parsed.data.command ? { command: parsed.data.command } : {})
      });
    } catch (error) {
      return failure(
        'TERMINAL_OPEN_FAILED',
        error instanceof Error ? error.message : 'Failed to open the system terminal'
      );
    }
    return success({
      opened: true,
      cwd: cwdResult.cwd,
      ...(parsed.data.command ? { command: parsed.data.command } : {})
    });
  }

  if (name === 'terminal_update_settings') {
    const parsed = updateSettingsSchema.safeParse(input);
    if (!parsed.success)
      return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal settings arguments');
    const current = await loadTerminalSettings(options.settingsDir);
    const next: TerminalSettings = {
      shell: parsed.data.shell !== undefined ? parsed.data.shell : current.shell,
      // 空串归一化为 null，避免配置里出现无意义的空值
      aiShell: parsed.data.aiShell === undefined ? current.aiShell : parsed.data.aiShell || null,
      fontSize: parsed.data.fontSize ?? current.fontSize,
      scrollback: parsed.data.scrollback ?? current.scrollback,
      copyOnSelect: parsed.data.copyOnSelect ?? current.copyOnSelect,
      webgl: parsed.data.webgl ?? current.webgl
    };
    if (next.shell) {
      try {
        if (!(await stat(next.shell)).isFile()) {
          return failure('TERMINAL_SETTINGS_INVALID', 'Shell path does not exist');
        }
      } catch {
        return failure('TERMINAL_SETTINGS_INVALID', 'Shell path does not exist');
      }
    }
    // AI shell 的路径形态需真实存在；裸命令名交由系统 PATH 解析
    if (next.aiShell && !isBareShellName(next.aiShell)) {
      try {
        if (!(await stat(next.aiShell)).isFile()) {
          return failure('TERMINAL_SETTINGS_INVALID', 'AI shell path does not exist');
        }
      } catch {
        return failure('TERMINAL_SETTINGS_INVALID', 'AI shell path does not exist');
      }
    }
    try {
      return success(await applyTerminalSettings(next, options.settingsDir));
    } catch (error) {
      return failure(
        'TERMINAL_SETTINGS_FAILED',
        error instanceof Error ? error.message : 'Failed to save terminal settings'
      );
    }
  }

  if (name === 'terminal_request_access') {
    const parsed = requestAccessSchema.safeParse(input);
    if (!parsed.success)
      return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal access request arguments');
    const snapshot = terminalService.readOutput(parsed.data.terminalId, 1);
    if (!snapshot || !isTerminalVisible(options, snapshot.terminal)) {
      return failure(
        'TERMINAL_NOT_FOUND',
        'Terminal not found or does not belong to the current session'
      );
    }
    if (snapshot.terminal.source === 'ai' || snapshot.terminal.aiAccess === true) {
      return success({
        terminalId: parsed.data.terminalId,
        allowed: true,
        alreadyGranted: true
      });
    }
    const granted = terminalService.setAiAccess(parsed.data.terminalId, true);
    return granted
      ? success({ terminalId: parsed.data.terminalId, allowed: true, alreadyGranted: false })
      : failure('TERMINAL_ACCESS_UPDATE_FAILED', 'Failed to update terminal access');
  }

  if (name === 'terminal_read') {
    const parsed = readSchema.safeParse(input);
    if (!parsed.success)
      return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal read arguments');
    const snapshot = terminalService.readOutput(
      parsed.data.terminalId,
      parsed.data.tailBytes ?? 4_000
    );
    if (!snapshot || !isTerminalVisible(options, snapshot.terminal)) {
      return failure(
        'TERMINAL_NOT_FOUND',
        'Terminal not found or does not belong to the current session'
      );
    }
    if (!isAiAccessGranted(snapshot.terminal)) return accessDenied();
    if (snapshot.terminal.status !== 'running') clearPendingInput(parsed.data.terminalId);
    return success({
      terminal: snapshot.terminal,
      output: snapshot.output,
      truncated: snapshot.truncated
    });
  }

  if (name === 'terminal_wait') {
    const parsed = waitSchema.safeParse(input);
    if (!parsed.success)
      return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal wait arguments');
    const timeoutMs = parsed.data.timeoutMs ?? 15_000;
    const deadline = Date.now() + timeoutMs;
    while (true) {
      if (options.signal?.aborted) {
        return failure('TERMINAL_WAIT_CANCELLED', 'Terminal wait cancelled');
      }
      const snapshot = terminalService.readOutput(parsed.data.terminalId, 200_000);
      if (!snapshot)
        return failure(
          'TERMINAL_NOT_FOUND',
          'Terminal not found or does not belong to the current session'
        );
      if (!isTerminalVisible(options, snapshot.terminal)) {
        return failure(
          'TERMINAL_NOT_FOUND',
          'Terminal not found or does not belong to the current session'
        );
      }
      if (!isAiAccessGranted(snapshot.terminal)) return accessDenied();
      if (snapshot.terminal.status !== 'running') clearPendingInput(parsed.data.terminalId);
      const matched = parsed.data.pattern
        ? snapshot.output.includes(parsed.data.pattern)
        : snapshot.terminal.status !== 'running';
      if (matched) {
        return success({
          terminalId: snapshot.terminal.id,
          status: snapshot.terminal.status,
          matched: true,
          timedOut: false,
          truncated: snapshot.truncated || snapshot.output.length > 4_000,
          output: snapshot.output.slice(-4_000)
        });
      }
      if (snapshot.terminal.status !== 'running') {
        return success({
          terminalId: snapshot.terminal.id,
          status: snapshot.terminal.status,
          matched: false,
          timedOut: false,
          truncated: snapshot.truncated || snapshot.output.length > 4_000,
          output: snapshot.output.slice(-4_000)
        });
      }
      if (Date.now() >= deadline) {
        return success({
          terminalId: snapshot.terminal.id,
          status: snapshot.terminal.status,
          matched: false,
          timedOut: true,
          truncated: snapshot.truncated || snapshot.output.length > 4_000,
          output: snapshot.output.slice(-4_000)
        });
      }
      await sleep(200);
    }
  }

  if (name === 'terminal_create') {
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal arguments');
    const defaultCwd = await resolveDefaultCwd(options.rootPaths);
    if (!parsed.data.cwd && !defaultCwd) {
      return failure(
        'TERMINAL_WORKSPACE_REQUIRED',
        'Select a workspace before creating an AI terminal'
      );
    }
    const cwdResult = await resolveAuthorizedCwd(parsed.data.cwd ?? defaultCwd!, options.rootPaths);
    if ('error' in cwdResult) {
      return failure('TERMINAL_INVALID_CWD', cwdResult.error);
    }
    const cwd = cwdResult.cwd;
    try {
      const settings = await loadTerminalSettings(options.settingsDir);
      const terminal = terminalService.create({
        sessionId: options.sessionId,
        cwd,
        shell: settings.shell,
        source: 'ai',
        ...(options.ownerId === undefined ? {} : { ownerId: options.ownerId }),
        ...(parsed.data.cols === undefined ? {} : { cols: parsed.data.cols }),
        ...(parsed.data.rows === undefined ? {} : { rows: parsed.data.rows })
      });
      return success(terminal);
    } catch (error) {
      return failure(
        'TERMINAL_CREATE_FAILED',
        error instanceof Error ? error.message : 'Failed to create terminal'
      );
    }
  }

  if (name === 'terminal_write') {
    const parsed = writeSchema.safeParse(input);
    if (!parsed.success)
      return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal write arguments');
    const snapshot = terminalService.readOutput(parsed.data.terminalId, 1);
    if (!snapshot || !isTerminalVisible(options, snapshot.terminal)) {
      return failure(
        'TERMINAL_NOT_FOUND',
        'Terminal not found or does not belong to the current session'
      );
    }
    if (!isAiAccessGranted(snapshot.terminal)) return accessDenied();
    if (snapshot.terminal.status !== 'running') {
      clearPendingInput(parsed.data.terminalId);
      return failure('TERMINAL_NOT_RUNNING', 'Terminal has exited; cannot write');
    }
    // 按终端 id + pid 记录未提交输入；复用标签会更换 pid，旧输入不会串到新 shell
    const key = pendingKey(snapshot.terminal);
    const data = parsed.data.data ?? '';
    const pending = pendingInput.get(key) ?? '';
    const candidate = `${pending}${data}`;
    const danger = detectDangerousCommand(candidate);
    if (danger) {
      pendingInput.delete(key);
      return failure('COMMAND_BLOCKED', danger);
    }
    const submits =
      parsed.data.submit === true || parsed.data.key === 'enter' || /[\r\n]/.test(data);
    if (submits || parsed.data.key === 'ctrl-c' || parsed.data.key === 'escape') {
      pendingInput.delete(key);
    } else if (candidate) {
      pendingInput.set(key, candidate.slice(-10_000));
    }
    let payload = data;
    if (parsed.data.submit && !/[\r\n]$/.test(payload)) payload += '\r';
    if (parsed.data.key) payload += keys[parsed.data.key] ?? '';
    if (!terminalService.write(parsed.data.terminalId, payload)) {
      return failure('TERMINAL_WRITE_FAILED', 'Failed to write to terminal');
    }
    return success({
      terminalId: parsed.data.terminalId,
      bytes: Buffer.byteLength(payload, 'utf8')
    });
  }

  if (name === 'terminal_close') {
    const parsed = closeSchema.safeParse(input);
    if (!parsed.success) return failure('TERMINAL_INVALID_INPUT', 'Invalid terminal id');
    if (!listForSession(options).some((terminal) => terminal.id === parsed.data.terminalId)) {
      return failure(
        'TERMINAL_NOT_FOUND',
        'Terminal not found or does not belong to the current session'
      );
    }
    const closed = terminalService.close(parsed.data.terminalId);
    if (closed) clearPendingInput(parsed.data.terminalId);
    return closed
      ? success({ terminalId: parsed.data.terminalId, closed })
      : failure('TERMINAL_CLOSE_FAILED', 'Failed to close terminal');
  }

  return failure('TERMINAL_UNKNOWN_ACTION', `Unknown terminal action: ${name}`);
};
