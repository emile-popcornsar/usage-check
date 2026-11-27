export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${hh}:${mm}`;
}

export function describeAge(fetchedAt: string | null, now: Date): string {
  if (fetchedAt === null) return '아직 조회하지 않음';
  const ms = now.getTime() - new Date(fetchedAt).getTime();
  if (ms < 60_000) return '방금 조회';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}분 전 조회`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}시간 전 조회`;
  return `${formatDateTime(fetchedAt)} 조회`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RESETS = /^(?:([A-Z][a-z]{2}) (\d{1,2}), )?(\d{1,2}(?::\d{2})?[ap]m)(?: \([^)]*\))?$/;

// "Dec 4, 8am (Asia/Seoul)", as Claude Code prints a reset time, becomes "12/4 8am" on a card.
// A text in any other form is shown as it is.
export function shortResets(raw: string): string {
  const m = RESETS.exec(raw);
  if (!m) return raw;
  if (m[1] === undefined) return m[3];
  const month = MONTHS.indexOf(m[1]) + 1;
  return month === 0 ? raw : `${month}/${m[2]} ${m[3]}`;
}
