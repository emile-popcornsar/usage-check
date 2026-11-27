import { it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountsService } from '../../src/main/accountsService';
import { loadStore, saveStore, EMPTY_STORE } from '../../src/main/store';
import type { ClaudeRunner, RunResult } from '../../src/main/claudeCli';
import type { Provider, StoredAccount, UsageLine } from '../../src/core/types';

const json = (o: object) => JSON.stringify(o);
const tmp = () => mkdtempSync(join(tmpdir(), 'usage check 챗지피티 '));
const folder = (dataDir: string, id: string) => join(dataDir, 'profiles', id);
const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false, aborted: false });

type Call = { args: string[]; configDir: string | null; input: string | undefined };
function fakeRunner(reply: (c: Call) => RunResult | Promise<RunResult>) {
  const calls: Call[] = [];
  const runner: ClaudeRunner = {
    run: async (args, opts) => { const c = { args: [...args], configDir: opts.configDir, input: opts.input }; calls.push(c); return reply(c); },
    dispose: () => {},
  };
  return { runner, calls };
}

// Claude Code: every folder is logged out unless a test says otherwise.
const claudeUsage = json({ is_error: false, num_turns: 0, total_cost_usd: 0, local_command: 'usage', result: 'Current week (all models): 18% used · resets Nov 11, 7am (Asia/Seoul)' });
const claude = (emailOf: (dir: string | null) => string | null = () => null) => fakeRunner((c) => {
  if (c.args[0] === '-p') return ok(claudeUsage);
  if (c.args[1] === 'status') { const e = emailOf(c.configDir); return e === null ? { ...ok(json({ loggedIn: false })), code: 1 } : ok(json({ loggedIn: true, email: e })); }
  return ok('');
});

// Codex: what `codex app-server` answers, by what was asked.
const isAccountRead = (c: Call) => c.args[0] === 'app-server' && c.input!.includes('"account/read"');
const isLimitsRead = (c: Call) => c.args[0] === 'app-server' && c.input!.includes('"account/rateLimits/read"');
const accountLine = (email: string | null) => json({ id: 2, result: { account: email === null ? null : { type: 'chatgpt', email, planType: 'plus' }, requiresOpenaiAuth: true } });
const limitsLine = (percent: number) => json({ id: 3, result: { rateLimits: { primary: { usedPercent: percent, windowDurationMins: 10080, resetsAt: 1796083200 }, secondary: null } } });
const limitsError = (message: string) => json({ id: 3, error: { code: -32600, message } });
const NOT_LOGGED_IN = 'codex account authentication required to read rate limits';
// A Codex where `emailOf(folder)` is logged in (null: logged out) and every logged-in folder is at `percent`.
const codex = (emailOf: (dir: string) => string | null, percent = 43) => fakeRunner((c) => {
  if (isAccountRead(c)) return ok(accountLine(emailOf(c.configDir!)));
  if (isLimitsRead(c)) return ok(emailOf(c.configDir!) === null ? limitsError(NOT_LOGGED_IN) : limitsLine(percent));
  return ok('');
});

const account = (id: string, provider: Provider, email: string, lines: UsageLine[] = []): StoredAccount =>
  ({ id, provider, email, addedAt: 'n', lines, fetchedAt: null, credentialExpiresAt: null });
const previous: UsageLine[] = [{ label: 'Current week', percent: 50, resetsText: 'Nov 9, 7am (Asia/Seoul)' }];
function seed(dataDir: string, accounts: StoredAccount[]): void {
  saveStore(dataDir, { ...EMPTY_STORE, accounts });
  for (const a of accounts) mkdirSync(folder(dataDir, a.id), { recursive: true });
}
function service(dataDir: string, claudeRunner: ClaudeRunner | null, codexRunner: ClaudeRunner | null) {
  return new AccountsService({
    dataDir, runner: claudeRunner, claudeVersion: '2.1.319', codex: { runner: codexRunner, version: codexRunner ? '0.172.0' : null },
    now: () => new Date(2026, 10, 27, 10, 0), newId: () => 'n1', onChange: () => {},
  });
}
const CODEX_MISSING = 'Codex를 찾을 수 없습니다. ChatGPT 계정의 사용량은 PC에 설치된 Codex를 통해 읽습니다. 터미널에서 npm install -g @openai/codex 로 설치한 뒤 이 프로그램을 다시 열어 주세요.';

it('adds a ChatGPT account and reads its weekly line', async () => {
  const dataDir = tmp();
  const cx = codex((dir) => (dir === folder(dataDir, 'n1') ? 'a@b.com' : null));
  const cl = claude();
  const svc = service(dataDir, cl.runner, cx.runner);
  await svc.addAccount('chatgpt');
  expect(cx.calls[0]).toMatchObject({ args: ['login'], configDir: folder(dataDir, 'n1') });
  expect(cx.calls.slice(1).map((c) => (isAccountRead(c) ? 'account' : isLimitsRead(c) ? 'limits' : c.args[0]))).toEqual(['account', 'limits']);
  expect(cl.calls.some((c) => c.args[1] === 'login')).toBe(false);
  expect(loadStore(dataDir).accounts).toMatchObject([{
    id: 'n1', provider: 'chatgpt', email: 'a@b.com', credentialExpiresAt: null,
    lines: [{ label: 'Current week', percent: 43 }],
  }]);
  const s = svc.getState();
  expect(s.accounts[0].status).toBe('ok');
  expect(s.notice).toEqual({ kind: 'info', text: 'a@b.com ChatGPT 계정을 등록했습니다.' });
});

it('reports Codex and the service of a running login', async () => {
  const dataDir = tmp();
  let finish!: (r: RunResult) => void;
  const cx = fakeRunner((c) => (c.args[0] === 'login' ? new Promise<RunResult>((r) => { finish = r; }) : ok(accountLine(null))));
  const svc = service(dataDir, claude().runner, cx.runner);
  expect(svc.getState().codex).toEqual({ found: true, version: '0.172.0' });
  expect(svc.getState().login).toEqual({ inProgress: false, provider: null });
  const adding = svc.addAccount('chatgpt');
  expect(svc.getState().login).toEqual({ inProgress: true, provider: 'chatgpt' });
  finish({ code: 1, stdout: '', stderr: '', timedOut: false, aborted: false });
  await adding;
  expect(svc.getState().login).toEqual({ inProgress: false, provider: null });
  expect(readdirSync(join(dataDir, 'profiles'))).toEqual([]);
});

it('keeps the same email on both services apart', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('c1', 'claude', 'a@b.com'), account('g1', 'chatgpt', 'a@b.com', previous)]);
  const cx = codex((dir) => (dir === folder(dataDir, 'n1') ? 'a@b.com' : null));
  const cl = claude((dir) => (dir === folder(dataDir, 'c1') ? 'a@b.com' : null));
  const svc = service(dataDir, cl.runner, cx.runner);
  await svc.relogin('g1');
  expect(svc.getState().accounts.map((a) => [a.id, a.provider])).toEqual([['c1', 'claude'], ['n1', 'chatgpt']]);
  expect(cl.calls.some((c) => c.args[1] === 'login' || c.args[1] === 'logout')).toBe(false);
  expect(cx.calls.filter((c) => c.args[0] === 'logout').map((c) => c.configDir)).toEqual([folder(dataDir, 'g1')]);
  expect(cx.calls.find((c) => c.args[0] === 'login')!.args).toEqual(['login']); // Codex takes no e-mail hint
  expect(existsSync(folder(dataDir, 'c1'))).toBe(true);
  expect(existsSync(folder(dataDir, 'g1'))).toBe(false);
  expect(svc.getState().notice).toEqual({ kind: 'info', text: 'a@b.com ChatGPT 로그인을 연장했습니다.' });
});

it('marks a ChatGPT folder without an account as login-required and keeps the last values', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('g1', 'chatgpt', 'a@b.com', previous)]);
  const svc = service(dataDir, claude().runner, codex(() => null).runner);
  await svc.refresh('start');
  expect(svc.getState().accounts[0]).toMatchObject({ status: 'login-required', lines: previous });
});

it('keeps the last values when Codex answers with an error but the account is there', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('g1', 'chatgpt', 'a@b.com', previous)]);
  const cx = fakeRunner((c) => ok(isAccountRead(c) ? accountLine('a@b.com') : limitsError('usage limit service unavailable')));
  const svc = service(dataDir, claude().runner, cx.runner);
  await svc.refresh('start');
  expect(svc.getState().accounts[0]).toMatchObject({ status: 'stale', failurePreview: ['usage limit service unavailable'], lines: previous });
});

it('keeps the last values when Codex answers nothing, and still reads the other accounts', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('g1', 'chatgpt', 'a@b.com', previous), account('c1', 'claude', 'x@t.com')]);
  const cx = fakeRunner(() => ({ code: null, stdout: '', stderr: '', timedOut: true, aborted: false }));
  const svc = service(dataDir, claude((dir) => (dir === folder(dataDir, 'c1') ? 'x@t.com' : null)).runner, cx.runner);
  await svc.refresh('start');
  const [g, c] = svc.getState().accounts;
  expect(g).toMatchObject({ status: 'stale', failurePreview: [], lines: previous });
  expect(c).toMatchObject({ status: 'ok', lines: [{ label: 'Current week (all models)', percent: 18 }] });
});

it('without Codex: adding only warns, cards are stale, removal still deletes the folder', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('g1', 'chatgpt', 'a@b.com', previous)]);
  const svc = service(dataDir, claude().runner, null);
  expect(svc.getState().codex).toEqual({ found: false, version: null });
  await svc.addAccount('chatgpt');
  expect(readdirSync(join(dataDir, 'profiles'))).toEqual(['g1']);
  expect(svc.getState().notice).toEqual({ kind: 'warn', text: CODEX_MISSING });
  expect(svc.getState().login.inProgress).toBe(false);
  await svc.relogin('g1');
  expect(readdirSync(join(dataDir, 'profiles'))).toEqual(['g1']);
  await svc.refresh('start');
  expect(svc.getState().accounts[0]).toMatchObject({ status: 'stale', failurePreview: ['Codex를 찾을 수 없습니다.'], lines: previous });
  await svc.removeAccount('g1');
  expect(existsSync(folder(dataDir, 'g1'))).toBe(false);
  expect(loadStore(dataDir).accounts).toEqual([]);
});

it('removes a ChatGPT account through codex logout', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('g1', 'chatgpt', 'a@b.com')]);
  const cx = codex(() => 'a@b.com');
  const cl = claude();
  const svc = service(dataDir, cl.runner, cx.runner);
  await svc.removeAccount('g1');
  expect(cx.calls.map((c) => [c.args, c.configDir])).toEqual([[['logout'], folder(dataDir, 'g1')]]);
  expect(cl.calls).toEqual([]);
  expect(existsSync(folder(dataDir, 'g1'))).toBe(false);
});

it('a ChatGPT read never pauses automatic refresh, and never runs Codex without an account folder', async () => {
  const dataDir = tmp();
  seed(dataDir, [account('g1', 'chatgpt', 'a@b.com')]);
  const cx = codex(() => 'a@b.com', 100);
  const svc = service(dataDir, claude().runner, cx.runner);
  await svc.refresh('start');
  expect(svc.getState().autoRefreshPaused).toBe(false);
  expect(svc.getState().accounts[0]).toMatchObject({ status: 'ok', lines: [{ percent: 100 }] });
  expect(cx.calls.every((c) => c.configDir === folder(dataDir, 'g1'))).toBe(true); // the default Codex login is never read
});
