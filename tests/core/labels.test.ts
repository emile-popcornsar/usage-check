import { it, expect } from 'vitest';
import { displayLabel, PROVIDER_NAMES } from '../../src/core/labels';

it('translates known labels and keeps unknown ones', () => {
  expect(displayLabel('Current week (all models)')).toBe('이번 주 (전체 모델)');
  expect(displayLabel('Current week (Fable)')).toBe('이번 주 (Fable)');
  expect(displayLabel('Current session')).toBe('현재 세션');
  expect(displayLabel('Something new')).toBe('Something new');
});
it('translates the ChatGPT weekly line and names both services', () => {
  expect(displayLabel('Current week')).toBe('이번 주');
  expect(PROVIDER_NAMES).toEqual({ claude: 'Claude', chatgpt: 'ChatGPT' });
});
