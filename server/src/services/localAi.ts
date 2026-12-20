import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { config } from '../config';
import { AppError } from '../lib/errors';
import { killProcessTree } from '../lib/exec';
import { log } from '../lib/logger';

export interface LocalLlmFiles {
  serverPath: string;
  modelPath: string;
  modelName: string;
  label: string;
}

export interface LocalWhisperFiles {
  cliPath: string;
  modelPath: string;
  modelName: string;
  label: string;
}

export interface RunningLocalLlm {
  baseUrl: string;
  modelName: string;
}

function present(filePath: string): boolean {
  if (!filePath) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function localLlmFiles(): LocalLlmFiles | null {
  if (!present(config.localLlmServerPath) || !present(config.localLlmModelPath)) return null;
  const modelName =
    config.localLlmModelName.trim() || path.basename(config.localLlmModelPath, path.extname(config.localLlmModelPath));
  const lower = config.localLlmModelPath.toLowerCase();
  const label = lower.includes('qwen2.5-1.5b')
    ? 'Built-in AI · Qwen2.5 1.5B'
    : `Built-in AI · ${modelName}`;
  return {
    serverPath: config.localLlmServerPath,
    modelPath: config.localLlmModelPath,
    modelName,
    label,
  };
}

export function localWhisperFiles(): LocalWhisperFiles | null {
  if (!present(config.whisperCliPath) || !present(config.whisperModelPath)) return null;
  const modelName =
    path.basename(config.whisperModelPath, path.extname(config.whisperModelPath)) || 'whisper';
  return {
    cliPath: config.whisperCliPath,
    modelPath: config.whisperModelPath,
    modelName,
    label: `Built-in Whisper · ${modelName}`,
  };
}

interface ServerState {
  child: ChildProcess;
  port: number;
  baseUrl: string;
  modelName: string;
  ready: boolean;
  exited: boolean;
  exitCode: number | null;
  exitSignal: NodeJS.Signals | null;
  spawnError: string;
  outputTail: string;
}

let serverState: ServerState | null = null;
let starting: Promise<ServerState> | null = null;
let exitHookInstalled = false;

function appendTail(current: string, chunk: Buffer | string): string {
  const next = current + chunk.toString();
  return next.length > 8000 ? next.slice(next.length - 8000) : next;
}

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once('exit', () => {
    const state = serverState;
    serverState = null;
    if (state && !state.exited) {
      try {
        killProcessTree(state.child);
      } catch {
        /* already gone */
      }
    }
  });
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      probe.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Could not reserve a local port for the built-in AI model.'));
      });
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startupDetail(state: ServerState): string {
  if (state.spawnError) return state.spawnError;
  if (state.exitCode !== null) return `The model process exited with code ${state.exitCode}.`;
  if (state.exitSignal) return `The model process stopped (${state.exitSignal}).`;
  const lines = state.outputTail
    .split(/\r?\n/)
    .map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter(Boolean);
  return lines.slice(-3).join(' ').slice(0, 320);
}

async function startLocalLlm(files: LocalLlmFiles): Promise<ServerState> {
  const port = await getFreePort();
  const args = [
    '-m',
    files.modelPath,
    '--alias',
    files.modelName,
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '-c',
    String(config.localLlmContextSize),
    '-np',
    '1',
    '--log-colors',
    'off',
  ];
  if (config.localLlmThreads > 0) {
    args.push('-t', String(config.localLlmThreads));
  }

  const state: ServerState = {
    child: spawn(files.serverPath, args, {
      cwd: path.dirname(files.serverPath),
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    modelName: files.modelName,
    ready: false,
    exited: false,
    exitCode: null,
    exitSignal: null,
    spawnError: '',
    outputTail: '',
  };
  serverState = state;
  installExitHook();

  state.child.stdout?.on('data', (chunk: Buffer) => {
    state.outputTail = appendTail(state.outputTail, chunk);
  });
  state.child.stderr?.on('data', (chunk: Buffer) => {
    state.outputTail = appendTail(state.outputTail, chunk);
  });
  state.child.once('error', (error: NodeJS.ErrnoException) => {
    state.spawnError =
      error.code === 'ENOENT'
        ? `Built-in AI runtime not found: ${files.serverPath}`
        : `Could not start the built-in AI runtime: ${error.message}`;
    state.exited = true;
    if (serverState === state) serverState = null;
    log.warn(state.spawnError);
  });
  state.child.once('exit', (code, signal) => {
    state.exited = true;
    state.exitCode = code;
    state.exitSignal = signal;
    if (serverState === state) serverState = null;
    if (state.ready) log.info(`Built-in AI model stopped (code ${code ?? 'none'}).`);
  });

  const deadline = Date.now() + config.localLlmStartupTimeoutMs;
  while (Date.now() < deadline) {
    if (state.exited) {
      throw new AppError(
        503,
        'LOCAL_AI_START_FAILED',
        'The built-in AI model could not start.',
        startupDetail(state) || 'Check that the bundled models folder is complete, then restart ClipForge.',
      );
    }
    try {
      const response = await fetch(`${state.baseUrl}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        await response.body?.cancel().catch(() => {});
        state.ready = true;
        log.info(`Built-in AI model ready on ${state.baseUrl} (${files.modelPath}).`);
        return state;
      }
      await response.body?.cancel().catch(() => {});
    } catch {
      /* still loading */
    }
    await delay(300);
  }

  try {
    killProcessTree(state.child);
  } catch {
    /* ignore */
  }
  if (serverState === state) serverState = null;
  state.exited = true;
  throw new AppError(
    504,
    'LOCAL_AI_START_TIMEOUT',
    'The built-in AI model took too long to load.',
    'Close other memory-heavy apps and try again, or lower LOCAL_LLM_CONTEXT_SIZE / raise LOCAL_LLM_STARTUP_TIMEOUT_SECONDS.',
  );
}

export async function ensureLocalLlmServer(): Promise<RunningLocalLlm> {
  const files = localLlmFiles();
  if (!files) {
    throw new AppError(
      503,
      'LOCAL_AI_MISSING',
      'The built-in AI model files are missing.',
      'Re-extract the complete portable folder. Expected bin\\llama\\llama-server.exe and models\\qwen2.5-1.5b-instruct-q4_k_m.gguf.',
    );
  }

  if (serverState && serverState.ready && !serverState.exited) {
    return { baseUrl: serverState.baseUrl, modelName: serverState.modelName };
  }
  if (starting) {
    const state = await starting;
    return { baseUrl: state.baseUrl, modelName: state.modelName };
  }

  if (serverState && !serverState.exited) {
    try {
      killProcessTree(serverState.child);
    } catch {
      /* ignore */
    }
    serverState = null;
  }

  const pending = startLocalLlm(files);
  starting = pending;
  try {
    const state = await pending;
    return { baseUrl: state.baseUrl, modelName: state.modelName };
  } catch (error) {
    if (serverState) {
      try {
        killProcessTree(serverState.child);
      } catch {
        /* ignore */
      }
      serverState = null;
    }
    throw error;
  } finally {
    if (starting === pending) starting = null;
  }
}

export function stopLocalLlmServer(): void {
  const state = serverState;
  serverState = null;
  if (!state || state.exited) return;
  try {
    killProcessTree(state.child);
  } catch {
    try {
      state.child.kill();
    } catch {
      /* ignore */
    }
  }
}
