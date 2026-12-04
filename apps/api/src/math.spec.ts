import { monthlySipNeeded, sipFutureValue, sipGap } from './math';

describe('SIP calculations', () => {
  it('calculates a zero-return projection without dividing by zero', () => {
    expect(sipFutureValue(1000, 0, 12)).toBe(12000);
    expect(monthlySipNeeded(12000, 0, 12)).toBe(1000);
  });

  it('computes a monthly shortfall and never reports a negative gap', () => {
    expect(sipGap(12000, 500, 0, 12)).toBe(500);
    expect(sipGap(12000, 1500, 0, 12)).toBe(0);
  });

  it('rejects invalid horizons and negative assumptions', () => {
    expect(() => sipFutureValue(100, 5, -1)).toThrow(RangeError);
    expect(() => monthlySipNeeded(100, -1, 12)).toThrow(RangeError);
  });
});
