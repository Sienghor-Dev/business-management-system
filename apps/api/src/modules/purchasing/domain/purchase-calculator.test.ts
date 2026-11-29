import { describe, expect, it } from 'vitest';
import { calculatePurchase } from './purchase-calculator';

const line = (o: Partial<{ quantity: string; unitCost: string; discountAmount: string; taxRate: string; taxRecoverable: boolean }> = {}) => ({
  quantity: '10', unitCost: '1000', discountAmount: '0', taxRate: '0', taxRecoverable: true, ...o,
});

describe('calculatePurchase', () => {
  it('Scenario C: 10 units at 1,000 KHR', () => {
    const r = calculatePurchase([line()], [], { pricesIncludeTax: false, exchangeRate: '1' });
    expect(r).toMatchObject({ total: '10000.0000', totalBase: '10000.0000' });
    expect(r.lines[0]!.landedUnitCostBase).toBe('1000.00000000');
  });

  it('allocates freight by value and capitalizes it', () => {
    const r = calculatePurchase([line({ quantity: '10', unitCost: '1000' }), line({ quantity: '5', unitCost: '4000' })], ['3000'], { pricesIncludeTax: false, exchangeRate: '1' });
    expect(r.lines.map((l) => l.allocatedAdditionalCost)).toEqual(['1000.0000', '2000.0000']);
    expect(r.lines[0]!.landedUnitCostBase).toBe('1100.00000000');
    expect(r.lines[1]!.landedUnitCostBase).toBe('4400.00000000');
    expect(r.total).toBe('33000.0000');
  });

  it('keeps recoverable VAT out of cost and capitalizes non-recoverable VAT', () => {
    const rec = calculatePurchase([line({ taxRate: '10' })], [], { pricesIncludeTax: false, exchangeRate: '1' });
    expect(rec).toMatchObject({ taxTotal: '1000.0000', total: '11000.0000' });
    expect(rec.lines[0]!.landedUnitCostBase).toBe('1000.00000000');
    const non = calculatePurchase([line({ taxRate: '10', taxRecoverable: false })], [], { pricesIncludeTax: false, exchangeRate: '1' });
    expect(non.lines[0]!.landedUnitCostBase).toBe('1100.00000000');
  });

  it('converts USD bills to base-currency costs', () => {
    const r = calculatePurchase([line({ quantity: '4', unitCost: '2.50' })], [], { pricesIncludeTax: false, exchangeRate: '4100' });
    expect(r).toMatchObject({ total: '10.0000', totalBase: '41000.0000' });
    expect(r.lines[0]!.landedUnitCostBase).toBe('10250.00000000');
  });

  it('extracts VAT from tax-inclusive prices', () => {
    const r = calculatePurchase([line({ quantity: '1', unitCost: '11000', taxRate: '10' })], [], { pricesIncludeTax: true, exchangeRate: '1' });
    expect(r.lines[0]).toMatchObject({ netAmount: '10000.0000', taxAmount: '1000.0000', lineTotal: '11000.0000' });
  });
});
