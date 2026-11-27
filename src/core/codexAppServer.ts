// What this program writes to `codex app-server` and how it reads the answers. One JSON object per line, both ways.
import { CODEX_WEEK_LABEL } from './labels';
import type { AuthStatus, UsageParse } from './types';

export const ACCOUNT_ID = 2;
export const LIMITS_ID = 3;

const WEEK_MINUTES = 10_080;
const NO_WEEK = '주간 한도 정보가 없습니다.';

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);

// The lines to write: the handshake, then the one request. Only these four methods are ever sent.
export function codexInput(want: 'account' | 'limits'): string {
  const request = want === 'account'
    ? { id: ACCOUNT_ID, method: 'account/read', params: { refreshToken: false } }
    : { id: LIMITS_ID, method: 'account/rateLimits/read' };
  const lines = [
    { id: 1, method: 'initialize', params: { clientInfo: { name: 'usage-check', version: '1' } } },
    { method: 'initialized' },
    request,
  ];
  return lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
}

// The answer with this id. Notifications and anything that is not JSON are skipped, which also covers a last
// line that is still arriving; answers can come in any order.
function answer(stdout: string, id: number): Json | null {
  for (const text of stdout.split('\n')) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    if (isObject(value) && value.id === id && ('result' in value || 'error' in value)) return value;
  }
  return null;
}

export function codexAnswered(stdout: string, id: number): boolean {
  return answer(stdout, id) !== null;
}

// "Dec 1, 9am (Asia/Seoul)", the form Claude Code prints, so both kinds of card read alike.
export function formatResetsAt(epochSeconds: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
    .formatToParts(new Date(epochSeconds * 1000));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const minute = part('minute') === '00' ? '' : `:${part('minute')}`;
  return `${part('month')} ${part('day')}, ${part('hour')}${minute}${part('dayPeriod').toLowerCase()} (${timeZone})`;
}

export function parseCodexUsage(stdout: string, timeZone: string): UsageParse {
  const got = answer(stdout, LIMITS_ID);
  if (!got) return { kind: 'unreadable', preview: [] };
  const noLines = (text: string): UsageParse => ({ kind: 'no-lines', preview: [text], credentialExpiresAt: null, modelCalled: false });
  if (!isObject(got.result)) {
    const message = isObject(got.error) && typeof got.error.message === 'string' ? got.error.message : NO_WEEK;
    return noLines(message);
  }
  const limits = isObject(got.result.rateLimits) ? got.result.rateLimits : {};
  const week = [limits.primary, limits.secondary].find(
    (w): w is Json => isObject(w) && w.windowDurationMins === WEEK_MINUTES && typeof w.usedPercent === 'number');
  if (!week) return noLines(NO_WEEK);
  // A number that is not a date Intl can format would throw; the line is then shown without its reset time.
  const resetsAt = week.resetsAt;
  const resetsText = typeof resetsAt === 'number' && Number.isFinite(new Date(resetsAt * 1000).getTime()) ? formatResetsAt(resetsAt, timeZone) : null;
  return {
    kind: 'ok',
    lines: [{ label: CODEX_WEEK_LABEL, percent: Math.round(week.usedPercent as number), resetsText }],
    credentialExpiresAt: null,
    modelCalled: false,
  };
}

export function parseCodexAccount(stdout: string): AuthStatus {
  const out: AuthStatus = { known: false, loggedIn: false, email: null, planTier: null, loginExpiresAt: null };
  const got = answer(stdout, ACCOUNT_ID);
  // No answer, or an error answer (an older Codex, an internal error), says nothing about the login.
  if (!got || !isObject(got.result)) return out;
  const account = got.result.account;
  if (!isObject(account) || account.type !== 'chatgpt' || typeof account.email !== 'string') return { ...out, known: true };
  return { known: true, loggedIn: true, email: account.email, planTier: typeof account.planType === 'string' ? account.planType : null, loginExpiresAt: null };
}
