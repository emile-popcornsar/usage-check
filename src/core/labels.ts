import type { Provider } from './types';

export const PROVIDER_NAMES: Readonly<Record<Provider, string>> = { claude: 'Claude', chatgpt: 'ChatGPT' };
// The label a ChatGPT account's weekly line is stored under (Claude Code's own labels come from its output).
export const CODEX_WEEK_LABEL = 'Current week';

export function displayLabel(raw: string): string {
  if (raw === 'Current week (all models)') return '이번 주 (전체 모델)';
  if (raw === CODEX_WEEK_LABEL) return '이번 주';
  if (raw === 'Current session') return '현재 세션';
  const week = /^Current week \((.+)\)$/.exec(raw);
  return week ? `이번 주 (${week[1]})` : raw;
}
