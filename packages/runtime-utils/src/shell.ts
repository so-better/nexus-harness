/**
 * Shell 命令执行辅助：危险命令识别、平台调用与环境变量白名单。
 */

import { existsSync } from 'node:fs';
import { basename } from 'node:path';

/**
 * Shell 词法分词：按空白切分，保留引号内容，把 shell 运算符拆成独立 token。
 * 只做词法切分，不执行任何变量/命令展开，供结构化危险命令判定使用。
 */
export const tokenizeShellCommand = (command: string): string[] => {
  const tokens: string[] = [];
  let current = '';
  let started = false;
  let quote: '"' | "'" | null = null;

  const flush = (): void => {
    if (!started) return;
    tokens.push(current);
    current = '';
    started = false;
  };

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '\\') {
      const next = command[index + 1];
      if (next !== undefined) {
        current += next;
        index += 1;
      }
      started = true;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (char === ' ' || char === '\t') {
      flush();
      continue;
    }
    if (char === '\n' || char === '\r') {
      flush();
      tokens.push(';');
      continue;
    }
    const two = command.slice(index, index + 2);
    if (two === '&&' || two === '||' || two === '>>' || two === '<<') {
      flush();
      tokens.push(two);
      index += 1;
      continue;
    }
    if (
      char === '|' ||
      char === '&' ||
      char === ';' ||
      char === '<' ||
      char === '>' ||
      char === '(' ||
      char === ')'
    ) {
      flush();
      tokens.push(char);
      continue;
    }
    current += char;
    started = true;
  }
  flush();
  return tokens;
};

const REDIRECT_OPERATORS = new Set(['>', '>>', '<', '<<']);
const LIST_OPERATORS = new Set([';', '&&', '||', '&', '(', ')']);

interface CommandSegment {
  argv: string[];
  /** 是否由管道 `|` 与上一段相连 */
  viaPipe: boolean;
}

/**
 * 把 token 流拆成简单命令段；丢弃重定向运算符与其目标，`|` 单独标记为管道连接。
 */
const splitCommandSegments = (tokens: readonly string[]): CommandSegment[] => {
  const segments: CommandSegment[] = [];
  let argv: string[] = [];
  let viaPipe = false;
  let nextViaPipe = false;

  const commit = (): void => {
    if (argv.length) segments.push({ argv, viaPipe });
    argv = [];
    viaPipe = false;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (REDIRECT_OPERATORS.has(token)) {
      index += 1; // 跳过重定向目标
      continue;
    }
    if (token === '|') {
      commit();
      nextViaPipe = true;
      continue;
    }
    if (LIST_OPERATORS.has(token)) {
      commit();
      nextViaPipe = false;
      continue;
    }
    // 形如 `2>` 的文件描述符数字紧邻重定向运算符时丢弃
    if (/^\d+$/.test(token) && REDIRECT_OPERATORS.has(tokens[index + 1] ?? '')) {
      index += 1;
      continue;
    }
    if (argv.length === 0) viaPipe = nextViaPipe;
    argv.push(token);
  }
  commit();
  return segments;
};

const commandName = (argv: readonly string[]): string => {
  const first = argv[0] ?? '';
  return basename(first).toLowerCase();
};

/** 展开 argv 中的短选项字符与长选项（如 `-rf` → r,f；`--force` → force）。 */
const optionFlags = (argv: readonly string[]): { short: Set<string>; long: Set<string> } => {
  const short = new Set<string>();
  const long = new Set<string>();
  for (const token of argv.slice(1)) {
    if (token === '--') break;
    if (token.startsWith('--')) {
      if (token.length > 2) long.add(token.slice(2));
    } else if (token.startsWith('-') && token.length > 1) {
      for (const char of token.slice(1)) short.add(char);
    }
  }
  return { short, long };
};

/** 递归强制删除时允许的构建/缓存目录名。 */
const SAFE_DELETE_NAMES = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'cache',
  '.cache',
  '.next',
  '.nuxt',
  '.turbo',
  '.parcel-cache',
  '.output',
  'target',
  'tmp',
  'temp',
  '__pycache__',
  '.pytest_cache'
]);

const INTERPRETERS = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'fish',
  'ksh',
  'python',
  'python3',
  'perl',
  'ruby',
  'node',
  'php'
]);
const DOWNLOADERS = new Set(['curl', 'wget']);

/** 判定 rm 目标是否为根/主目录/系统目录/通配符等受保护位置。 */
const isProtectedDeleteTarget = (raw: string): boolean => {
  const target = raw.replace(/[\\/]+$/, '');
  if (target === '' || target === '*' || target === '/*') return true;
  if (target === '.' || target === '..' || target === '~' || target.startsWith('~/')) return true;
  if (/^\/(Users|home|var|etc|System|private|bin|usr|opt|Library|Volumes)$/.test(target))
    return true;
  if (target === '/') return true;
  return false;
};

const evaluateSegment = (segment: CommandSegment): string | undefined => {
  const { argv } = segment;
  const name = commandName(argv);
  if (!name) return undefined;
  const { short, long } = optionFlags(argv);
  const args = argv.slice(1).filter((token) => !token.startsWith('-'));

  if (name === 'sudo' || name === 'su' || name === 'doas')
    return 'Privilege-escalation commands are not allowed';
  if (name.startsWith('mkfs')) return 'Disk-wiping operations are not allowed';
  if (name === 'dd' && argv.some((token) => token.startsWith('if=/dev/')))
    return 'Disk-wiping operations are not allowed';
  if (name === 'shutdown' || name === 'reboot' || name === 'halt' || name === 'poweroff') {
    return 'Shutdown/reboot is not allowed';
  }
  if (name === 'chmod' && args.some((token) => token === '777' || token === '0777')) {
    return 'World-writable permissions are not allowed';
  }
  if (name === 'git') {
    if (argv[1] === 'reset' && long.has('hard'))
      return 'Hard-resetting the repository is not allowed';
    if (argv[1] === 'clean' && (short.has('f') || long.has('force'))) {
      return 'Force-cleaning untracked files is not allowed';
    }
  }
  if (name === 'find' && argv.includes('-delete')) return 'Bulk file deletion is not allowed';
  if (name === 'rm') {
    const recursive = short.has('r') || short.has('R') || long.has('recursive');
    const force = short.has('f') || long.has('force');
    if (!recursive && !force) return undefined;
    for (const target of args) {
      if (isProtectedDeleteTarget(target)) {
        return 'Deleting root/home, system directories, or wildcards is not allowed';
      }
    }
    if (recursive && force) {
      for (const target of args) {
        const base = basename(target.replace(/[\\/]+$/, ''));
        if (!SAFE_DELETE_NAMES.has(base)) {
          return `Recursive force deletion of non-build directories is not allowed: ${target}`;
        }
      }
    }
  }
  return undefined;
};

/**
 * 结构化识别危险命令并返回拦截原因：分词 → 拆分简单命令 → 逐段规则判定。
 * 相比纯正则，能覆盖 `chmod -R 777`、`git clean -d -f`、`curl … | zsh` 等变体。
 */
export const detectDangerousCommand = (command: string): string | undefined => {
  // fork 炸弹难以分词，保留正则兜底
  if (/:\(\)\s*\{\s*:\|:&\s*\}\s*;:/.test(command)) return 'Fork bombs are not allowed';

  const segments = splitCommandSegments(tokenizeShellCommand(command));
  for (const segment of segments) {
    const reason = evaluateSegment(segment);
    if (reason) return reason;
  }

  // 管道执行远程脚本：同一管道内既有下载器又有解释器
  const pipelines: CommandSegment[][] = [];
  let pipeline: CommandSegment[] = [];
  for (const segment of segments) {
    if (segment.viaPipe && pipeline.length) pipeline.push(segment);
    else {
      if (pipeline.length) pipelines.push(pipeline);
      pipeline = [segment];
    }
  }
  if (pipeline.length) pipelines.push(pipeline);
  for (const stages of pipelines) {
    const names = stages.map((stage) => commandName(stage.argv));
    if (
      names.some((item) => DOWNLOADERS.has(item)) &&
      names.some((item) => INTERPRETERS.has(item))
    ) {
      return 'Piping a remote script into a shell is not allowed';
    }
  }

  return undefined;
};

/**
 * 按可执行文件名推断非交互式调用参数；无法识别时回退到 POSIX 风格 `-c`。
 */
const commandArgsFor = (file: string, command: string): string[] => {
  const name = basename(file).toLowerCase();
  if (/^(pwsh|powershell)(\.exe)?$/.test(name)) {
    return ['-NoProfile', '-NonInteractive', '-Command', command];
  }
  if (/^cmd(\.exe)?$/.test(name)) {
    return ['/d', '/s', '/c', command];
  }
  return ['-c', command];
};

/**
 * 判断是否为裸命令名（不含路径分隔符）；裸命令名交由系统 PATH 解析。
 */
export const isBareShellName = (value: string): boolean =>
  !value.includes('/') && !value.includes('\\');

/**
 * 解析执行命令使用的 shell 文件：配置值可用时优先，否则按平台默认。
 * 路径形态需真实存在；裸命令名（如 `pwsh`）不校验存在性，交给系统 PATH。
 */
export const resolveShellFile = (configuredShell?: string | null): string => {
  if (configuredShell) {
    if (isBareShellName(configuredShell) || existsSync(configuredShell)) return configuredShell;
  }
  if (process.platform === 'win32') return 'powershell.exe';
  return process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash';
};

/**
 * 按平台与可选配置生成 Shell 调用参数；配置的 shell 必须是真实存在的文件。
 */
export const buildShellInvocation = (
  command: string,
  configuredShell?: string | null
): { file: string; args: string[] } => {
  const file = resolveShellFile(configuredShell);
  return { file, args: commandArgsFor(file, command) };
};

/**
 * 按平台清理 shell 环境变量，避免继承无关密钥。
 */
export const createShellEnvironment = (): NodeJS.ProcessEnv => {
  if (process.platform === 'win32') {
    return {
      PATH: process.env['PATH'] ?? '',
      SystemRoot: process.env['SystemRoot'] ?? '',
      TEMP: process.env['TEMP'] ?? '',
      USERPROFILE: process.env['USERPROFILE'] ?? ''
    };
  }
  return {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    HOME: process.env['HOME'] ?? '',
    USER: process.env['USER'] ?? '',
    TMPDIR: process.env['TMPDIR'] ?? '/tmp',
    LANG: process.env['LANG'] ?? 'en_US.UTF-8'
  };
};
