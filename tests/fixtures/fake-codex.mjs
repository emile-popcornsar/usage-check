// Fake Codex for tests and smoke runs. Its state is $CODEX_HOME/fake.json:
// { "account": {...}|null, "rateLimits": {...}, "limitsError": "...", "silent": true } — every field optional.
import { existsSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const home = process.env.CODEX_HOME;
const stateFile = () => (home ? join(home, 'fake.json') : null);
const readState = () => {
  const f = stateFile();
  return f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');

if (args[0] === '--version') {
  console.log(`codex-cli ${process.env.FAKE_CODEX_VERSION || '0.172.0'}`);
} else if (args[0] === 'login') {
  const src = process.env.FAKE_CODEX_LOGIN;
  if (!src || !home) process.exit(1);
  const delay = JSON.parse(readFileSync(src, 'utf8')).delayMs;
  if (delay) await sleep(delay);
  copyFileSync(src, join(home, 'fake.json'));
  console.error('Successfully logged in');
} else if (args[0] === 'logout') {
  if (home) rmSync(join(home, 'fake.json'), { force: true });
} else if (args[0] === 'app-server') {
  // Like the real one: answers line by line, never ends by itself, and writes nothing more once stdin closes.
  say({ method: 'configWarning', params: {} });
  const state = readState();
  const rl = createInterface({ input: process.stdin });
  rl.on('line', (text) => {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (m.id === undefined) return;
    if (m.method === 'initialize') say({ id: m.id, result: { userAgent: 'fake' } });
    else if (state?.silent) return;
    else if (m.method === 'account/read') say({ id: m.id, result: { account: state?.account ?? null, requiresOpenaiAuth: true } });
    else if (m.method === 'account/rateLimits/read') {
      if (!state || state.limitsError || !state.rateLimits) {
        say({ id: m.id, error: { code: -32600, message: state?.limitsError ?? 'codex account authentication required to read rate limits' } });
      } else say({ id: m.id, result: { rateLimits: state.rateLimits, rateLimitsByLimitId: { codex: state.rateLimits } } });
    } else say({ id: m.id, error: { code: -32601, message: `fake codex does not know ${m.method}` } });
  });
  rl.on('close', () => process.exit(0));
} else if (args[0] === 'echo-env') {
  console.log(JSON.stringify({ CODEX_HOME: process.env.CODEX_HOME, OPENAI_API_KEY: process.env.OPENAI_API_KEY, cwd: process.cwd(), args }));
} else if (args[0] === 'sleep') {
  await sleep(60_000);
}
