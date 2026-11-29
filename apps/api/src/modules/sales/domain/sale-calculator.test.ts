import { describe, expect, it } from 'vitest';
import { applyTenders, calculateSale } from './sale-calculator';

const line = (o: Partial<{ quantity: string; unitPrice: string; lineDiscount: string; taxRate: string }> = {}) => ({
  productId: 'p', quantity: '1', unitPrice: '0', lineDiscount: '0', taxRate: '0', ...o,
});

describe('calculateSale', () => {
  it('Free package: 3 × Coca-Cola at 2,500 KHR', () => {
    const r = calculateSale([line({ quantity: '3', unitPrice: '2500' })], '0', { pricesIncludeTax: false, decimals: 0 });
    expect(r.total).toBe('7500.0000');
    expect(r.taxTotal).toBe('0.0000');
  });

  it('allocates an order discount across lines exactly', () => {
    const r = calculateSale([line({ unitPrice: '1000' }), line({ unitPrice: '1000' }), line({ unitPrice: '1000' })], '1000', { pricesIncludeTax: false, decimals: 0 });
    expect(r.lines.map((l) => l.discountAmount)).toEqual(['334.0000', '333.0000', '333.0000']);
    expect(r.total).toBe('2000.0000');
    expect(r.discountTotal).toBe('1000.0000');
  });

  it('adds 10% VAT on exclusive prices', () => {
    const r = calculateSale([line({ quantity: '2', unitPrice: '12.50', taxRate: '10' })], '0', { pricesIncludeTax: false, decimals: 2 });
    expect(r.lines[0]).toMatchObject({ netAmount: '25.0000', taxAmount: '2.5000', lineTotal: '27.5000' });
  });

  it('extracts VAT from inclusive prices', () => {
    const r = calculateSale([line({ unitPrice: '11000', taxRate: '10' })], '0', { pricesIncludeTax: true, decimals: 0 });
    expect(r.lines[0]).toMatchObject({ netAmount: '10000.0000', taxAmount: '1000.0000', lineTotal: '11000.0000' });
    expect(r.total).toBe('11000.0000');
  });

  it('rejects discounts larger than the amount', () => {
    expect(() => calculateSale([line({ unitPrice: '100', lineDiscount: '150' })], '0', { pricesIncludeTax: false, decimals: 0 })).toThrow();
    expect(() => calculateSale([line({ unitPrice: '100' })], '101', { pricesIncludeTax: false, decimals: 0 })).toThrow();
  });
});

describe('applyTenders', () => {
  it('gives change from cash', () => {
    const r = applyTenders('7500', [{ method: 'cash', amount: '10000', rate: '1' }], 0);
    expect(r.change).toBe('2500.0000');
    expect(r.paid).toBe('7500.0000');
    expect(r.tenders[0]!.amountApplied).toBe('7500.0000');
  });

  it('accepts mixed USD and KHR cash', () => {
    const r = applyTenders('45000', [{ method: 'cash', amount: '10', rate: '4100' }, { method: 'cash', amount: '5000', rate: '1' }], 0);
    expect(r.change).toBe('1000.0000');
    expect(r.tenders.map((t) => t.amountApplied)).toEqual(['40000.0000', '5000.0000']);
  });

  it('rejects short payment and change from card', () => {
    expect(() => applyTenders('5000', [{ method: 'cash', amount: '4000', rate: '1' }], 0)).toThrow(/short/);
    expect(() => applyTenders('5000', [{ method: 'card', amount: '6000', rate: '1' }], 0)).toThrow(/cannot exceed/);
  });

  it('leaves a receivable for credit sales', () => {
    const r = applyTenders('10000', [{ method: 'cash', amount: '4000', rate: '1' }, { method: 'credit', amount: '6000', rate: '1' }], 0);
    expect(r.balanceDue).toBe('6000.0000');
    expect(r.paid).toBe('4000.0000');
  });
});
