import { execFile, spawn, type ChildProcess } from 'node:child_process';

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
  errorMessage?: string;
}

/** Run a short-lived command and capture its output. Never rejects. */
export function execCapture(
  command: string,
  args: string[],
  options: { timeoutMs?: number; maxBuffer?: number } = {},
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        timeout: options.timeoutMs ?? 15000,
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
        let code = 0;
        if (err) {
          if (typeof err.code === 'number') code = err.code;
          else code = 1;
        }
        resolve({
          stdout: typeof stdout === 'string' ? stdout : String(stdout ?? ''),
          stderr: typeof stderr === 'string' ? stderr : String(stderr ?? ''),
          code,
          timedOut: Boolean(err?.killed),
          errorMessage: err?.message,
        });
      },
    );
  });
}

export interface SpawnOptions {
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

export interface SpawnResult {
  code: number;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  aborted: boolean;
  errorMessage?: string;
  stderrTail: string;
  stdoutTail: string;
}

const TAIL_LIMIT = 64 * 1024;

function appendTail(current: string, chunk: string): string {
  const next = current + chunk;
  return next.length > TAIL_LIMIT ? next.slice(next.length - TAIL_LIMIT) : next;
}

/** Best-effort process tree termination on Windows and POSIX. */
export function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      child.kill();
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/**
 * Start a long-running process with line callbacks, timeout, abort support, and
 * bounded output tails. Never rejects: inspect the returned result instead.
 */
export function spawnProcess(command: string, args: string[], options: SpawnOptions = {}): {
  child: ChildProcess;
  done: Promise<SpawnResult>;
} {
  const child = spawn(command, args, {
    cwd: options.cwd,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutTail = '';
  let stderrTail = '';
  let stdoutPending = '';
  let stderrPending = '';
  let timedOut = false;
  let aborted = false;
  let spawnError: string | undefined;
  let settled = false;

  const feed = (
    chunk: Buffer,
    which: 'stdout' | 'stderr',
    onLine?: (line: string) => void,
  ) => {
    let text = chunk.toString('utf8');
    if (which === 'stdout') stdoutTail = appendTail(stdoutTail, text);
    else stderrTail = appendTail(stderrTail, text);

    let pending = (which === 'stdout' ? stdoutPending : stderrPending) + text;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? '';
    if (which === 'stdout') stdoutPending = pending;
    else stderrPending = pending;
    if (onLine) {
      for (const line of lines) onLine(line.replace(/\r$/, ''));
    }
    text = '';
  };

  child.stdout?.on('data', (chunk: Buffer) => feed(chunk, 'stdout', options.onStdoutLine));
  child.stderr?.on('data', (chunk: Buffer) => feed(chunk, 'stderr', options.onStderrLine));

  let timer: NodeJS.Timeout | undefined;
  if (options.timeoutMs && options.timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, options.timeoutMs);
  }

  const onAbort = () => {
    aborted = true;
    killProcessTree(child);
  };
  if (options.signal) {
    if (options.signal.aborted) {
      onAbort();
    } else {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  const done = new Promise<SpawnResult>((resolve) => {
    const finish = (code: number, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);

      const flush = (pending: string, tail: string, onLine?: (line: string) => void) => {
        if (pending && onLine) onLine(pending.replace(/\r$/, ''));
        return tail;
      };
      stdoutTail = flush(stdoutPending, stdoutTail, options.onStdoutLine);
      stderrTail = flush(stderrPending, stderrTail, options.onStderrLine);

      resolve({
        code,
        signal,
        timedOut,
        aborted,
        errorMessage: spawnError,
        stderrTail,
        stdoutTail,
      });
    };

    child.once('error', (error) => {
      const err = error as NodeJS.ErrnoException;
      spawnError = err.code === 'ENOENT' ? `Command not found: ${command}` : err.message;
      finish(-1, null);
    });
    child.once('close', (code, signal) => finish(code ?? -1, signal));
  });

  return { child, done };
}
