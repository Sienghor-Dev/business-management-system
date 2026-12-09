import { describe, expect, it } from 'vitest';
import { parseWeight, soldByWeight, weightIn } from './scale-parse';

describe('scale readings', () => {
  it('reads the usual formats', () => {
    expect(parseWeight('ST,GS,+  1.234kg')).toEqual({ grams: 1234, stable: true });
    expect(parseWeight('US,GS,+  0.500kg')).toEqual({ grams: 500, stable: false });
    expect(parseWeight('  0.750 kg')).toEqual({ grams: 750, stable: true });
    expect(parseWeight('250 g')).toEqual({ grams: 250, stable: true });
    expect(parseWeight('1,5')).toEqual({ grams: 1500, stable: true });
    expect(parseWeight('2.000 lb')?.grams).toBeCloseTo(907.185, 2);
    expect(parseWeight('ERROR')).toBeNull();
  });

  it('gives the weight in the product\'s unit', () => {
    expect(weightIn('kg', 1234)).toBe('1.234');
    expect(weightIn('g', 1234)).toBe('1234');
    expect(weightIn('pcs', 1234)).toBeNull();
    expect([soldByWeight('KG'), soldByWeight('box')]).toEqual([true, false]);
  });
});
