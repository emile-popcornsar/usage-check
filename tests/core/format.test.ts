import { it, expect } from 'vitest';
import { describeAge, formatDateTime, shortResets } from '../../src/core/format';

const now = new Date(2026, 10, 6, 15, 46);
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

it('describes how long ago the last read was', () => {
  expect(describeAge(null, now)).toBe('아직 조회하지 않음');
  expect(describeAge(ago(20_000), now)).toBe('방금 조회');
  expect(describeAge(ago(3 * 60_000), now)).toBe('3분 전 조회');
  expect(describeAge(ago(2 * 3_600_000), now)).toBe('2시간 전 조회');
  expect(describeAge(new Date(2026, 10, 2, 14, 10).toISOString(), now)).toBe('11월 2일 14:10 조회');
});
it('formats a local date and time', () => {
  expect(formatDateTime(new Date(2026, 10, 30, 14, 10).toISOString())).toBe('11월 30일 14:10');
});
it('shortens a reset time to month/day and time, without the time zone', () => {
  expect(shortResets('Dec 4, 8am (Asia/Seoul)')).toBe('12/4 8am');
  expect(shortResets('Nov 11, 6:59am (Asia/Seoul)')).toBe('11/11 6:59am');
  expect(shortResets('Jan 1, 12pm (America/New_York)')).toBe('1/1 12pm');
  expect(shortResets('Dec 4, 8am')).toBe('12/4 8am');
  expect(shortResets('3pm (Asia/Seoul)')).toBe('3pm'); // a reset later the same day has no date
});
it('leaves a reset text it does not know as it is', () => {
  expect(shortResets('in 2 hours')).toBe('in 2 hours');
  expect(shortResets('Foo 4, 8am (Asia/Seoul)')).toBe('Foo 4, 8am (Asia/Seoul)');
  expect(shortResets('x')).toBe('x');
});
