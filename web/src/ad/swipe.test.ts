import { expect, it } from 'vitest';
import { step } from './swipe';

it('멀리 밀거나 빠르게 튕기면 이웃 탭', () => {
  expect(step(-60, 0)).toBe(1); expect(step(60, 0)).toBe(-1);
  expect(step(-20, -0.6)).toBe(1); expect(step(20, 0.6)).toBe(-1);
});
it('살짝 밀거나 도로 튕기면 제자리', () => {
  expect(step(-30, -0.1)).toBe(0); expect(step(-10, -2)).toBe(0); expect(step(-80, 0.5)).toBe(0); expect(step(0, 0)).toBe(0);
});
