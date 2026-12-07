import { describe, expect, it } from 'vitest';
import { earnReversalDue, maxRedeemablePoints, pointsEarned, redemptionValue } from './loyalty';

const riel = { spendPerPoint: '1000', pointValue: '10', minRedeemPoints: 0 };
const dollars = { spendPerPoint: '1', pointValue: '0.01', minRedeemPoints: 0 };

describe('loyalty points', () => {
  it('earns whole points on the total', () => {
    expect(pointsEarned('20500', riel)).toBe(20);
    expect(pointsEarned('999', riel)).toBe(0);
    expect(pointsEarned('0', riel)).toBe(0);
    expect(pointsEarned('12.99', dollars)).toBe(12);
  });

  it('values points to the minor unit', () => {
    expect(redemptionValue(150, riel, 0).toString()).toBe('1500');
    expect(redemptionValue(150, dollars, 2).toString()).toBe('1.5');
  });

  it('never redeems more than the balance or what is left to pay', () => {
    expect(maxRedeemablePoints(500, '20500', riel)).toBe(500);
    expect(maxRedeemablePoints(5000, '20500', riel)).toBe(2050);
    expect(maxRedeemablePoints(5000, '20505', riel)).toBe(2050);
    expect(maxRedeemablePoints(0, '20500', riel)).toBe(0);
    expect(maxRedeemablePoints(-20, '20500', riel)).toBe(0);
    expect(maxRedeemablePoints(100, '0', riel)).toBe(0);
  });

  it('takes earned points back in proportion to refunds, exactly in total', () => {
    // 20 points on 20,500: refund 10,250 (half) → 10 back; the other half → the last 10.
    expect(earnReversalDue(20, '20500', '10250', 0)).toBe(10);
    expect(earnReversalDue(20, '20500', '20500', 10)).toBe(10);
    // Three refunds of a third: rounding never takes back more than earned.
    const total = '30000';
    let back = 0;
    for (const refunded of ['10000', '20000', '30000']) back += earnReversalDue(7, total, refunded, back);
    expect(back).toBe(7);
    expect(earnReversalDue(0, '1000', '1000', 0)).toBe(0);
  });
});
