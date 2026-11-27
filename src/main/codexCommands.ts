// The Codex commands this program runs for a ChatGPT account. Reads go through `codex app-server` (Codex has no
// one-shot command that prints the usage); login and logout are Codex's own commands, as with Claude Code.
import type { AuthStatus, UsageParse } from '../core/types';
import { ACCOUNT_ID, LIMITS_ID, codexAnswered, codexInput, parseCodexAccount, parseCodexUsage } from '../core/codexAppServer';
import type { ClaudeRunner, RunResult } from './claudeCli';

export const CODEX_TIMEOUT = { version: 15_000, read: 60_000, login: 300_000, logout: 30_000 } as const;

// Only Codex's own line ("codex-cli 0.172.0") counts.
export async function readCodexVersion(r: ClaudeRunner): Promise<string | null> {
  const out = await r.run(['--version'], { configDir: null, timeoutMs: CODEX_TIMEOUT.version });
  return /codex-cli (\d+\.\d+\.\d+)/.exec(out.stdout)?.[1] ?? null;
}

// The run is ended as soon as the answer is there; app-server never ends by itself.
export async function readCodexUsage(r: ClaudeRunner, home: string): Promise<UsageParse> {
  const out = await r.run(['app-server'], {
    configDir: home, timeoutMs: CODEX_TIMEOUT.read, input: codexInput('limits'), until: (s) => codexAnswered(s, LIMITS_ID),
  });
  return parseCodexUsage(out.stdout, Intl.DateTimeFormat().resolvedOptions().timeZone);
}

export async function readCodexAccount(r: ClaudeRunner, home: string): Promise<AuthStatus> {
  const out = await r.run(['app-server'], {
    configDir: home, timeoutMs: CODEX_TIMEOUT.read, input: codexInput('account'), until: (s) => codexAnswered(s, ACCOUNT_ID),
  });
  return parseCodexAccount(out.stdout);
}

// Codex opens the browser itself and ends when the login is done. It has no option to name the account beforehand.
export function startCodexLogin(r: ClaudeRunner, home: string): { done: Promise<RunResult>; cancel(): void } {
  const controller = new AbortController();
  return { done: r.run(['login'], { configDir: home, timeoutMs: CODEX_TIMEOUT.login, signal: controller.signal }), cancel: () => controller.abort() };
}

// The runner never rejects, and a failed logout is not reported: the folder is deleted next either way.
export async function codexLogout(r: ClaudeRunner, home: string): Promise<void> {
  await r.run(['logout'], { configDir: home, timeoutMs: CODEX_TIMEOUT.logout });
}
