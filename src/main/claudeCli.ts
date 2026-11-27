import { spawn, type ChildProcess, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { posix, win32 } from 'node:path';

export type RunResult = { code: number | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean };
export type RunOptions = {
  configDir: string | null;
  timeoutMs: number;
  signal?: AbortSignal;
  input?: string; // written to stdin, which then stays open (Codex's app-server stops answering once stdin closes)
  until?: (stdout: string) => boolean; // checked after every piece of output; once true the process tree is ended
};
// Runs one command-line program: Claude Code, or Codex when made with CODEX_KIND.
export type ClaudeRunner = {
  run(args: readonly string[], opts: RunOptions): Promise<RunResult>;
  dispose(): void;
};
// How a program is told which account folder to use, and which variables would make it use some other login.
export type RunnerKind = { configVar: string; stripped: readonly string[] };

// Variables that would make Claude Code use some other login than the account folder.
export const STRIPPED_ENV: readonly string[] = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
  'ANTHROPIC_PROFILE', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
];
// The same for Codex; CODEX_SQLITE_HOME would move its state files out of the account folder.
export const CODEX_STRIPPED_ENV: readonly string[] = ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_BASE_URL', 'CODEX_SQLITE_HOME'];
export const CLAUDE_KIND: RunnerKind = { configVar: 'CLAUDE_CONFIG_DIR', stripped: STRIPPED_ENV };
export const CODEX_KIND: RunnerKind = { configVar: 'CODEX_HOME', stripped: CODEX_STRIPPED_ENV };

// cmd expands these before it reads quotes, so they cannot be passed safely through a shell.
const SHELL_UNSAFE = ['"', '%', '!', String.fromCharCode(13), String.fromCharCode(10)];

const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;

// End the child and everything it started (a .cmd runs through a shell, so the shell has children).
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
  } else {
    child.kill('SIGKILL');
  }
}

export function createRunner(claudePath: string, workDir: string, baseEnv: NodeJS.ProcessEnv, kind: RunnerKind = CLAUDE_KIND): ClaudeRunner {
  const running = new Set<ChildProcess>();
  const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(claudePath);

  function run(args: readonly string[], opts: RunOptions): Promise<RunResult> {
    const env: NodeJS.ProcessEnv = { ...baseEnv };
    if (opts.configDir !== null) {
      const remove = new Set([...kind.stripped, kind.configVar]);
      for (const key of Object.keys(env)) {
        if (remove.has(process.platform === 'win32' ? key.toUpperCase() : key)) delete env[key];
      }
      env[kind.configVar] = opts.configDir;
    }
    const failure = (message: string): RunResult => ({ code: null, stdout: '', stderr: message, timedOut: false, aborted: false });
    if (viaShell && args.some((a) => SHELL_UNSAFE.some((c) => a.includes(c)))) {
      return Promise.resolve(failure('argument contains a character the Windows shell cannot pass safely (% ! " or a line break)'));
    }
    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let aborted = false;
      let settled = false;
      const stdin = opts.input === undefined ? 'ignore' : 'pipe';
      const common = { cwd: workDir, env, windowsHide: true, stdio: [stdin, 'pipe', 'pipe'] as ['ignore' | 'pipe', 'pipe', 'pipe'] };
      let child: ChildProcessByStdio<Writable | null, Readable, Readable>;
      try {
        // stdout and stderr are always pipes; only stdin differs, which the overloads cannot tell from a union.
        child = (viaShell
          ? spawn([claudePath, ...args].map(quote).join(' '), [], { ...common, shell: true })
          : spawn(claudePath, [...args], common)) as ChildProcessByStdio<Writable | null, Readable, Readable>;
      } catch (e) {
        resolve(failure(e instanceof Error ? e.message : String(e)));
        return;
      }
      running.add(child);

      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        running.delete(child);
        resolve({ code, stdout, stderr, timedOut, aborted });
      };
      const timer = setTimeout(() => { timedOut = true; killTree(child); }, opts.timeoutMs);
      const onAbort = () => { aborted = true; killTree(child); };
      if (opts.signal?.aborted) onAbort();
      else opts.signal?.addEventListener('abort', onAbort, { once: true });

      let reached = false; // `until` has ended the run
      child.stdout.setEncoding('utf8').on('data', (d: string) => {
        stdout += d;
        if (!reached && opts.until?.(stdout)) { reached = true; killTree(child); }
      });
      if (child.stdin && opts.input !== undefined) {
        child.stdin.on('error', () => {}); // the program may be gone before it has read everything
        child.stdin.write(opts.input);
      }
      child.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
      child.on('error', (e) => { stderr += e.message; finish(null); });
      child.on('close', (code) => finish(code));
    });
  }

  return { run, dispose: () => { for (const child of running) killTree(child); } };
}

// A saved path that exists but does not answer --version is treated as not found, so the no-claude screen can replace it.
// A path found on PATH or in a known place is used as before, even if its version could not be read.
export function claudeUsable(found: string | null, savedPath: string | null, version: string | null): boolean {
  return found !== null && !(found === savedPath && version === null);
}

type Where = { env: NodeJS.ProcessEnv; platform: NodeJS.Platform; homeDir: string; exists: (p: string) => boolean };

// `name` on PATH (as name.exe or name.cmd on Windows), then in the places it is usually installed.
function findProgram(name: string, o: Where): string | null {
  const win = o.platform === 'win32';
  const path = win ? win32 : posix;
  const names = win ? [`${name}.exe`, `${name}.cmd`] : [name];
  const pathVar = o.env.PATH ?? o.env.Path ?? '';
  for (const dir of pathVar.split(win ? ';' : ':').filter(Boolean)) {
    for (const file of names) {
      const candidate = path.join(dir, file);
      if (o.exists(candidate)) return candidate;
    }
  }
  const known = win
    ? [path.join(o.homeDir, '.local', 'bin', `${name}.exe`), ...(o.env.APPDATA ? [path.join(o.env.APPDATA, 'npm', `${name}.cmd`)] : [])]
    : [path.join(o.homeDir, '.local', 'bin', name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, path.join(o.homeDir, '.npm-global', 'bin', name)];
  return known.find((p) => o.exists(p)) ?? null;
}

export function findClaude(o: Where & { override: string | null; exclusive: boolean }): string | null {
  if (o.override !== null && o.exists(o.override)) return o.override;
  if (o.exclusive) return null;
  return findProgram('claude', o);
}

// An override (tests, smoke runs) is that path or nothing. The path is not saved: Codex is looked for at every start.
export function findCodex(o: Where & { override: string | null }): string | null {
  if (o.override !== null) return o.exists(o.override) ? o.override : null;
  return findProgram('codex', o);
}
