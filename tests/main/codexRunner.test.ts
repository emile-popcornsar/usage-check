import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CODEX_KIND, CODEX_STRIPPED_ENV, createRunner, findCodex } from '../../src/main/claudeCli';
import { ACCOUNT_ID, LIMITS_ID, codexAnswered, codexInput, parseCodexAccount } from '../../src/core/codexAppServer';

const fakeCodex = resolve('tests/fixtures/fake-codex.cmd');
const tmp = () => mkdtempSync(join(tmpdir(), 'usage check 코덱스 ')); // 공백과 한글이 든 경로

describe('codex runner', () => {
  it('passes the account folder as CODEX_HOME and strips OpenAI credentials', async () => {
    const profile = join(tmp(), '계정 폴더'); mkdirSync(profile);
    const r = createRunner(fakeCodex, tmp(), { ...process.env, OPENAI_API_KEY: 'sk-no', CODEX_HOME: 'C:\\elsewhere' }, CODEX_KIND);
    const seen = JSON.parse((await r.run(['echo-env'], { configDir: profile, timeoutMs: 20_000 })).stdout.trim().split('\n').pop()!);
    expect(seen.CODEX_HOME).toBe(profile);
    expect(seen.OPENAI_API_KEY).toBeUndefined();
  });
  it('writes the input, keeps stdin open and ends the process once the answer is there', async () => {
    const profile = tmp();
    writeFileSync(join(profile, 'fake.json'), JSON.stringify({ account: { type: 'chatgpt', email: 'a@b.com', planType: 'plus' } }));
    const r = createRunner(fakeCodex, tmp(), process.env, CODEX_KIND);
    const started = Date.now();
    const out = await r.run(['app-server'], { configDir: profile, timeoutMs: 20_000, input: codexInput('account'), until: (s) => codexAnswered(s, ACCOUNT_ID) });
    expect(out.timedOut).toBe(false);
    expect(out.aborted).toBe(false);
    expect(parseCodexAccount(out.stdout)).toMatchObject({ loggedIn: true, email: 'a@b.com' });
    expect(Date.now() - started).toBeLessThan(15_000); // ended by `until`, not by the timeout
  });
  it('times out when the answer never comes', async () => {
    const profile = tmp(); writeFileSync(join(profile, 'fake.json'), JSON.stringify({ silent: true }));
    const out = await createRunner(fakeCodex, tmp(), process.env, CODEX_KIND)
      .run(['app-server'], { configDir: profile, timeoutMs: 1_500, input: codexInput('limits'), until: (s) => codexAnswered(s, LIMITS_ID) });
    expect(out.timedOut).toBe(true);
  });
  it('strips the listed Codex variables', () => {
    expect(CODEX_STRIPPED_ENV).toEqual(['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'OPENAI_BASE_URL', 'CODEX_SQLITE_HOME']);
  });
});

describe('findCodex', () => {
  const win = { env: { PATH: 'C:\\a;C:\\b', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, platform: 'win32' as const, homeDir: 'C:\\Users\\u' };
  it('takes the override or nothing', () => {
    expect(findCodex({ ...win, override: 'X:\\codex.cmd', exists: (p) => p === 'X:\\codex.cmd' })).toBe('X:\\codex.cmd');
    expect(findCodex({ ...win, override: 'X:\\codex.cmd', exists: (p) => p === 'C:\\a\\codex.exe' })).toBeNull();
  });
  it('searches PATH, then the usual places', () => {
    expect(findCodex({ ...win, override: null, exists: (p) => p === 'C:\\b\\codex.cmd' })).toBe('C:\\b\\codex.cmd');
    const npm = 'C:\\Users\\u\\AppData\\Roaming\\npm\\codex.cmd';
    expect(findCodex({ ...win, override: null, exists: (p) => p === npm })).toBe(npm);
    expect(findCodex({ ...win, override: null, exists: () => false })).toBeNull();
    expect(findCodex({ env: { PATH: '/usr/bin' }, platform: 'darwin', homeDir: '/Users/u', override: null, exists: (p) => p === '/opt/homebrew/bin/codex' }))
      .toBe('/opt/homebrew/bin/codex');
  });
});
