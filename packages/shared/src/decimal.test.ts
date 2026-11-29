import { describe, expect, it } from 'vitest';
import { add, allocate, div, mul, round, sum, toMoney, toQuantity } from './decimal';

describe('decimal', () => {
  it('avoids floating point errors', () => {
    expect(add('0.1', '0.2').toString()).toBe('0.3');
    expect(mul('19.99', '3').toString()).toBe('59.97');
  });
  it('rounds half up', () => {
    expect(round('2.345', 2).toString()).toBe('2.35');
    expect(round('-2.345', 2).toString()).toBe('-2.35');
    expect(toMoney('1.00005')).toBe('1.0001');
    expect(toQuantity('3')).toBe('3.000000');
  });
  it('rejects division by zero', () => {
    expect(() => div(1, 0)).toThrow(RangeError);
  });
  it('allocates exactly with largest remainder', () => {
    const parts = allocate('100', ['1', '1', '1']);
    expect(sum(parts).toString()).toBe('100');
    expect(parts).toEqual(['33.3334', '33.3333', '33.3333']);
    expect(allocate('10', ['0', '0'])).toEqual(['10.0000', '0.0000']);
    expect(sum(allocate('-7', ['3', '4'])).toString()).toBe('-7');
  });
});
