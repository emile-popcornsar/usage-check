import { it, expect } from 'vitest';
import { ACCOUNT_ID, LIMITS_ID, codexAnswered, codexInput, formatResetsAt, parseCodexAccount, parseCodexUsage } from '../../src/core/codexAppServer';

const line = (o: object) => JSON.stringify(o);
const limits = (rateLimits: object) => line({ id: 3, result: { rateLimits, rateLimitsByLimitId: {} } });
const week = { usedPercent: 34, windowDurationMins: 10080, resetsAt: 1796083200 };
const fiveHours = { usedPercent: 71, windowDurationMins: 300, resetsAt: 1796094000 };
// What `codex app-server` prints besides the answers: notifications, a stray warning, the answer to initialize.
const noise = [line({ method: 'configWarning', params: {} }), 'WARNING: not json', line({ id: 1, result: { userAgent: 'x' } })];

it('formats a reset time the way Claude Code prints it', () => {
  expect(formatResetsAt(1796083200, 'Asia/Seoul')).toBe('Dec 1, 9am (Asia/Seoul)');
  expect(formatResetsAt(1796094000, 'Asia/Seoul')).toBe('Dec 1, 12pm (Asia/Seoul)');
  expect(formatResetsAt(1796139000, 'Asia/Seoul')).toBe('Dec 2, 12:30am (Asia/Seoul)');
  expect(formatResetsAt(1796269956, 'America/New_York')).toBe('Dec 2, 10:52pm (America/New_York)');
});
it('reads the weekly window, wherever it is, and nothing else', () => {
  const expected = { kind: 'ok', lines: [{ label: 'Current week', percent: 34, resetsText: 'Dec 1, 9am (Asia/Seoul)' }], credentialExpiresAt: null, modelCalled: false };
  expect(parseCodexUsage([...noise, limits({ primary: week, secondary: null })].join('\n'), 'Asia/Seoul')).toEqual(expected);
  expect(parseCodexUsage(limits({ primary: fiveHours, secondary: week }), 'Asia/Seoul')).toEqual(expected);
  expect(parseCodexUsage(limits({ primary: week, secondary: null }).replace(/$/, '\r'), 'Asia/Seoul')).toEqual(expected); // Windows line ends
});
it('rounds the percent and leaves out a missing reset time', () => {
  const r = parseCodexUsage(limits({ primary: { usedPercent: 100.6, windowDurationMins: 10080, resetsAt: null }, secondary: null }), 'Asia/Seoul');
  expect(r).toMatchObject({ kind: 'ok', lines: [{ percent: 101, resetsText: null }] });
});
it('leaves out a reset time that is not a real date instead of failing', () => {
  const r = parseCodexUsage(limits({ primary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: 9e15 }, secondary: null }), 'Asia/Seoul');
  expect(r).toMatchObject({ kind: 'ok', lines: [{ percent: 12, resetsText: null }] });
});
it('reports no weekly window, an error answer and no answer differently', () => {
  const noLines = { kind: 'no-lines', credentialExpiresAt: null, modelCalled: false };
  expect(parseCodexUsage(limits({ primary: fiveHours, secondary: null }), 'Asia/Seoul')).toEqual({ ...noLines, preview: ['주간 한도 정보가 없습니다.'] });
  expect(parseCodexUsage(line({ id: 3, result: {} }), 'Asia/Seoul')).toEqual({ ...noLines, preview: ['주간 한도 정보가 없습니다.'] });
  expect(parseCodexUsage(line({ id: 3, error: { code: -32600, message: 'codex account authentication required to read rate limits' } }), 'Asia/Seoul'))
    .toEqual({ ...noLines, preview: ['codex account authentication required to read rate limits'] });
  expect(parseCodexUsage(noise.join('\n'), 'Asia/Seoul')).toEqual({ kind: 'unreadable', preview: [] });
  expect(parseCodexUsage('', 'Asia/Seoul')).toEqual({ kind: 'unreadable', preview: [] });
});
it('reads the account', () => {
  const acct = (account: object | null) => line({ id: 2, result: { account, requiresOpenaiAuth: true } });
  expect(parseCodexAccount([...noise, acct({ type: 'chatgpt', email: 'a@b.com', planType: 'plus', workspaceName: null })].join('\n')))
    .toEqual({ known: true, loggedIn: true, email: 'a@b.com', planTier: 'plus', loginExpiresAt: null });
  const out = { known: true, loggedIn: false, email: null, planTier: null, loginExpiresAt: null };
  expect(parseCodexAccount(acct(null))).toEqual(out);
  expect(parseCodexAccount(acct({ type: 'apiKey' }))).toEqual(out);
  expect(parseCodexAccount(acct({ type: 'chatgpt', email: null, planType: 'plus' }))).toEqual(out);
  // An error answer says nothing about the login (an older Codex, an internal error): unknown, never "logged out".
  expect(parseCodexAccount(line({ id: 2, error: { message: 'x' } }))).toEqual({ ...out, known: false });
  expect(parseCodexAccount(noise.join('\n'))).toEqual({ ...out, known: false });
});
it('knows when an answer has arrived, in any order and only from whole lines', () => {
  const both = [limits({ primary: week }), line({ id: 2, result: { account: null } })].join('\n') + '\n';
  expect(codexAnswered(both, ACCOUNT_ID)).toBe(true);
  expect(codexAnswered(both, LIMITS_ID)).toBe(true);
  expect(codexAnswered(noise.join('\n') + '\n', LIMITS_ID)).toBe(false);
  expect(codexAnswered('{"id":3,"result":{"rateLim', LIMITS_ID)).toBe(false); // a chunk that stops in the middle of the line
  expect(codexAnswered(line({ id: 3, error: { message: 'x' } }) + '\n', LIMITS_ID)).toBe(true);
  expect(codexAnswered(line({ id: 3, method: 'some/request', params: {} }) + '\n', LIMITS_ID)).toBe(false); // a request from Codex, not an answer
});
it('writes only the agreed requests', () => {
  expect(codexInput('limits').trimEnd().split('\n').map((l) => JSON.parse(l).method)).toEqual(['initialize', 'initialized', 'account/rateLimits/read']);
  expect(codexInput('account').trimEnd().split('\n').map((l) => JSON.parse(l))).toEqual([
    { id: 1, method: 'initialize', params: { clientInfo: { name: 'usage-check', version: '1' } } },
    { method: 'initialized' },
    { id: 2, method: 'account/read', params: { refreshToken: false } },
  ]);
  expect(codexInput('limits').endsWith('\n')).toBe(true);
});
