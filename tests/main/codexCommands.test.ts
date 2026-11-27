import { it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CODEX_KIND, createRunner, type ClaudeRunner } from '../../src/main/claudeCli';
import { codexLogout, readCodexAccount, readCodexUsage, readCodexVersion, startCodexLogin } from '../../src/main/codexCommands';

const fakeCodex = resolve('tests/fixtures/fake-codex.cmd');
const tmp = () => mkdtempSync(join(tmpdir(), 'usage check 코덱스 명령 '));
const runner = (extra: NodeJS.ProcessEnv = {}) => createRunner(fakeCodex, tmp(), { ...process.env, ...extra }, CODEX_KIND);
const printing = (stdout: string): ClaudeRunner => ({
  run: async () => ({ code: 0, stdout, stderr: '', timedOut: false, aborted: false }),
  dispose: () => {},
});
const account = { type: 'chatgpt', email: 'a@b.com', planType: 'plus' };
const week = { primary: { usedPercent: 43, windowDurationMins: 10080, resetsAt: 1796083200 }, secondary: null };

it('reads the version only from Codex\'s own --version line', async () => {
  expect(await readCodexVersion(runner())).toBe('0.172.0');
  expect(await readCodexVersion(printing('10.9.2\n'))).toBeNull(); // npm.cmd
  expect(await readCodexVersion(printing('2.1.322 (Claude Code)\n'))).toBeNull();
  expect(await readCodexVersion(printing(''))).toBeNull();
});
it('reads usage and the account from a logged-in folder', async () => {
  const home = tmp(); writeFileSync(join(home, 'fake.json'), JSON.stringify({ account, rateLimits: week }));
  expect(await readCodexUsage(runner(), home)).toMatchObject({ kind: 'ok', lines: [{ label: 'Current week', percent: 43 }], modelCalled: false });
  expect(await readCodexAccount(runner(), home)).toMatchObject({ known: true, loggedIn: true, email: 'a@b.com' });
});
it('reads an empty folder as logged out', async () => {
  const home = tmp();
  expect(await readCodexUsage(runner(), home)).toMatchObject({ kind: 'no-lines', preview: ['codex account authentication required to read rate limits'] });
  expect(await readCodexAccount(runner(), home)).toMatchObject({ known: true, loggedIn: false });
});
it('logs in into the folder and logs out of it', async () => {
  const src = join(tmp(), 'login.json'); writeFileSync(src, JSON.stringify({ account, rateLimits: week }));
  const home = tmp();
  const r = runner({ FAKE_CODEX_LOGIN: src });
  expect((await startCodexLogin(r, home).done).code).toBe(0);
  expect((await readCodexAccount(r, home)).email).toBe('a@b.com');
  await codexLogout(r, home);
  expect((await readCodexAccount(r, home)).loggedIn).toBe(false);
});
it('cancels a login', async () => {
  const src = join(tmp(), 'login.json'); writeFileSync(src, JSON.stringify({ account, delayMs: 30_000 }));
  const home = tmp();
  const login = startCodexLogin(runner({ FAKE_CODEX_LOGIN: src }), home);
  setTimeout(() => login.cancel(), 500);
  expect((await login.done).aborted).toBe(true);
  expect((await readCodexAccount(runner(), home)).loggedIn).toBe(false);
});
