/**
 * run_python 工具：在授权目录内运行 Python 脚本。
 * 缺少运行时时先经用户确认再安装到 userData；依赖包通过 pip 安装同样需要确认。
 */

import { mt } from '../../i18n';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { AgentToolDefinition, ToolExecutionResult } from '@nexus/core';
import { createShellEnvironment } from '@nexus/runtime-utils';
import { getAppDataPaths } from '../storage/paths';
import {
  detectPython,
  ensureInstalledPython,
  installPackages,
  missingPackages,
  type PythonRuntime
} from '../python/python-runtime';

const MAX_OUTPUT_BYTES = 200_000;

/**
 * 校验 pip 依赖规格：以字母数字开头，可带 extras 与版本约束，禁止以 `-` 开头以防注入 pip 选项。
 * 版本段限定安全字符集，避免分号/引号等进入参数。
 */
export const isValidPackageSpec = (value: string): boolean =>
  /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9._,-]+\])?([<>=!~][A-Za-z0-9._*+=<>!~,\s-]*)?$/.test(
    value
  );

const inputSchema = z
  .object({
    code: z.string().min(1).max(200_000),
    cwd: z.string().optional(),
    packages: z.array(z.string().min(1).max(200)).max(50).optional(),
    timeoutMs: z.number().int().positive().max(120_000).optional()
  })
  .strict();

export const runPythonToolDefinition: AgentToolDefinition = {
  name: 'run_python',
  // 工具说明（英文）：在授权工作目录内运行一段 Python 脚本，适合数据处理、批量文件操作等一步到位的任务。缺少 Python 运行时会请求安装到本机用户目录；packages 中列出的依赖会通过 pip 联网安装。需要审批。
  description:
    'Run a Python script inside the authorized working directory; suited to data processing and batch file operations. When the Python runtime is missing it asks to install into the local user directory; dependencies listed in packages are installed over the network via pip. Requires approval.',
  permission: 'execute',
  requiresApproval: true,
  inputSchema: {
    type: 'object',
    properties: {
      // 参数说明（英文）：Python 源码
      code: { type: 'string', description: 'Python source code' },
      // 参数说明（英文）：相对工作目录根的执行目录，默认根目录
      cwd: {
        type: 'string',
        description:
          'Execution directory relative to the working directory root; defaults to the root'
      },
      packages: {
        type: 'array',
        items: { type: 'string' },
        // 参数说明（英文）：需要 pip 安装的第三方依赖包名
        description: 'Third-party dependency package names to install with pip'
      },
      // 参数说明（英文）：超时毫秒，默认 30000，上限 120000
      timeoutMs: {
        type: 'number',
        description: 'Timeout in milliseconds, default 30000, max 120000'
      }
    },
    required: ['code'],
    additionalProperties: false
  }
};

/** 工具进度阶段：安装阶段来自运行时服务，packages 为依赖安装。 */
export interface RunPythonProgress {
  phase: 'fetch' | 'download' | 'verify' | 'extract' | 'packages' | 'done';
  ratio?: number;
  detail?: string;
}

export interface RunPythonOptions {
  /** 把相对目录解析为授权范围内的绝对路径 */
  resolveCwd: (target: string) => Promise<string>;
  /** 安装运行时 / 安装依赖前的用户确认；返回 false 表示拒绝 */
  confirm: (request: { title: string; description: string }) => Promise<boolean>;
  /** 安装进度回调，用于向前端推送 tool.progress */
  onProgress?: (progress: RunPythonProgress) => void;
  /** 是否允许触发安装（子代理为 false，缺失时返回可操作提示由主 Agent 安装） */
  allowInstall?: boolean;
  signal?: AbortSignal;
}

const failure = (code: string, message: string): ToolExecutionResult => ({
  ok: false,
  output: '',
  error: { code, message }
});

/**
 * 写入临时脚本并在授权目录内执行，捕获输出、超时终止进程树。
 */
const runScript = async (
  runtime: PythonRuntime,
  code: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<ToolExecutionResult> => {
  const directory = await mkdtemp(join(tmpdir(), 'nexus-pyrun-'));
  const script = join(directory, 'main.py');
  await writeFile(script, code, 'utf8');

  return new Promise<ToolExecutionResult>((resolve) => {
    const child = spawn(runtime.file, [...runtime.baseArgs, script], {
      cwd,
      env: { ...createShellEnvironment(), PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
      detached: process.platform !== 'win32'
    });
    let output = '';
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    let finished = false;

    const cleanup = (): void => {
      rm(directory, { recursive: true, force: true }).catch(() => undefined);
    };

    const killTree = (): void => {
      if (!child.pid) return;
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        } else {
          process.kill(-child.pid, 'SIGTERM');
        }
      } catch {
        child.kill('SIGTERM');
      }
    };

    const finish = (code_: number | null, error?: string): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      cleanup();
      // 取消优先于其它原因，避免被误判为脚本执行失败
      if (aborted) {
        // 错误信息（英文）：执行已取消
        resolve(failure('PYTHON_CANCELLED', 'Execution cancelled'));
        return;
      }
      if (timedOut) {
        // 错误信息（英文）：执行超时
        resolve(failure('PYTHON_TIMEOUT', `Execution timed out (${timeoutMs}ms)`));
        return;
      }
      if (truncated) {
        resolve({
          ok: false,
          output,
          // 错误信息（英文）：输出超限被截断
          error: {
            code: 'PYTHON_OUTPUT_TRUNCATED',
            message: 'Output exceeded the limit and was truncated'
          }
        });
        return;
      }
      if (error) {
        resolve(failure('PYTHON_FAILED', error));
        return;
      }
      if (code_ === 0) resolve({ ok: true, output });
      // 错误信息（英文）：退出码
      else resolve(failure('PYTHON_EXIT_NONZERO', `Exit code ${code_ ?? 'unknown'}`));
    };

    const onAbort = (): void => {
      aborted = true;
      killTree();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMs);

    const append = (chunk: Buffer): void => {
      if (truncated) return;
      output += chunk.toString('utf8');
      if (Buffer.byteLength(output, 'utf8') > MAX_OUTPUT_BYTES) {
        output = output.slice(0, MAX_OUTPUT_BYTES);
        truncated = true;
        killTree();
      }
    };

    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (error) => finish(null, error.message));
    child.on('close', (exitCode) => finish(exitCode));
  });
};

/**
 * 执行 run_python：确保运行时与依赖就绪后运行脚本。
 */
export const executeRunPythonTool = async (
  input: unknown,
  options: RunPythonOptions
): Promise<ToolExecutionResult> => {
  const parsed = inputSchema.safeParse(input);
  // 错误信息（英文）：run_python 参数不合法
  if (!parsed.success) return failure('PYTHON_INVALID_INPUT', 'Invalid run_python parameters');

  const packages = parsed.data.packages ?? [];
  const invalid = packages.find((name) => !isValidPackageSpec(name));
  // 错误信息（英文）：依赖名不合法
  if (invalid) return failure('PYTHON_INVALID_PACKAGE', `Invalid package name: ${invalid}`);

  const root = getAppDataPaths().root;
  const signal = options.signal ? { signal: options.signal } : {};
  try {
    let runtime = await detectPython(root);
    if (!runtime) {
      // 子代理不触发安装：返回可操作提示，由主 Agent 安装一次后复用
      if (options.allowInstall === false) {
        return failure(
          'PYTHON_INSTALL_REQUIRED',
          // 错误信息（英文）：子代理不安装 Python 运行时；请由主 Agent 调用 run_python 触发一次安装
          'A subagent does not install the Python runtime. Ask the main Agent to call run_python to trigger an installation (which asks the user to confirm); the subagent can then reuse it.'
        );
      }
      const approved = await options.confirm({
        title: mt('python.installRuntimeTitle'),
        description: mt('python.installRuntimeDesc')
      });
      // 错误信息（英文）：用户拒绝安装 Python 运行时
      if (!approved)
        return failure('PYTHON_INSTALL_DENIED', 'The user declined to install the Python runtime');
      try {
        // 单飞安装：并发 Run 触发的安装共享同一次执行
        runtime = await ensureInstalledPython(root, {
          ...signal,
          onProgress: (progress) =>
            options.onProgress?.({
              phase: progress.phase,
              ...(progress.ratio === undefined ? {} : { ratio: progress.ratio })
            })
        });
      } catch (error) {
        return failure(
          'PYTHON_INSTALL_FAILED',
          // 错误信息（英文）：安装 Python 运行时失败
          error instanceof Error ? error.message : 'Failed to install the Python runtime'
        );
      }
    }

    if (packages.length) {
      // 已安装的依赖跳过网络与审批
      const missing = await missingPackages(runtime, packages, signal);
      if (missing.length) {
        // 子代理不安装依赖：提示由主 Agent 安装
        if (options.allowInstall === false) {
          return failure(
            'PYTHON_PACKAGES_REQUIRED',
            // 错误信息（英文）：子代理不安装 Python 依赖；请由主 Agent 调用 run_python 安装后再继续
            `A subagent does not install Python dependencies (missing: ${missing.join(', ')}). Ask the main Agent to call run_python to install them, then continue.`
          );
        }
        const approved = await options.confirm({
          title: mt('python.installDepsTitle'),
          description: mt('python.installDepsDesc', { packages: missing.join(', ') })
        });
        // 错误信息（英文）：用户拒绝安装依赖
        if (!approved)
          return failure('PYTHON_PACKAGES_DENIED', 'The user declined to install dependencies');
        try {
          options.onProgress?.({ phase: 'packages', detail: missing.join(', ') });
          await installPackages(runtime, missing, signal);
        } catch (error) {
          return failure(
            'PYTHON_PACKAGES_FAILED',
            // 错误信息（英文）：安装 Python 依赖失败
            error instanceof Error ? error.message : 'Failed to install Python dependencies'
          );
        }
      }
    }

    const cwd = await options.resolveCwd(parsed.data.cwd ?? '.');
    return await runScript(
      runtime,
      parsed.data.code,
      cwd,
      parsed.data.timeoutMs ?? 30_000,
      options.signal
    );
  } catch (error) {
    // 错误信息（英文）：Python 执行失败
    return failure(
      'PYTHON_RUN_FAILED',
      error instanceof Error ? error.message : 'Python execution failed'
    );
  }
};
