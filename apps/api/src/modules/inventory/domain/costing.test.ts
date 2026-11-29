import { describe, expect, it } from 'vitest';
import { applyIssue, applyReceipt, applyReceiptAtAverage, applyRevaluation } from './costing';
import { canIssue } from './stock-policy';

const empty = { quantity: '0', averageCost: '0', totalValue: '0' };

describe('moving weighted average', () => {
  it('averages successive receipts', () => {
    const a = applyReceipt(empty, '10', '1000');
    expect(a.next).toEqual({ quantity: '10.000000', averageCost: '1000.00000000', totalValue: '10000.0000' });
    const b = applyReceipt(a.next, '10', '1500');
    expect(b.next.averageCost).toBe('1250.00000000');
    expect(b.next.totalValue).toBe('25000.0000');
    expect(b.valueChange).toBe('15000.0000');
  });

  it('issues at average and keeps value consistent', () => {
    const a = applyReceipt(empty, '3', '1000');
    const b = applyReceipt(a.next, '1', '2000'); // avg 1250, value 5000
    const c = applyIssue(b.next, '1');
    expect(c.valueChange).toBe('-1250.0000');
    expect(c.next).toEqual({ quantity: '3.000000', averageCost: '1250.00000000', totalValue: '3750.0000' });
    const d = applyIssue(c.next, '3');
    expect(d.next.totalValue).toBe('0.0000');
    expect(d.valueChange).toBe('-3750.0000');
  });

  it('handles repeating decimals without value drift', () => {
    let s = applyReceipt(empty, '3', '10').next; // 30
    s = applyReceipt(s, '1', '11').next; // 41 / 4 = 10.25
    s = applyReceipt(s, '2', '10.333').next;
    const out = applyIssue(s, '6');
    expect(out.next.totalValue).toBe('0.0000');
  });

  it('receipt into negative stock adopts the incoming cost', () => {
    const neg = applyIssue(applyReceipt(empty, '1', '500').next, '3').next; // qty -2
    expect(neg.quantity).toBe('-2.000000');
    const r = applyReceipt(neg, '5', '600');
    expect(r.next.quantity).toBe('3.000000');
    expect(r.next.averageCost).toBe('600.00000000');
    expect(r.next.totalValue).toBe('1800.0000');
  });

  it('receipt at average does not change the average', () => {
    const s = applyReceipt(empty, '4', '250').next;
    const r = applyReceiptAtAverage(s, '2');
    expect(r.next.averageCost).toBe('250.00000000');
    expect(r.next.totalValue).toBe('1500.0000');
  });

  it('revaluation sets value for on-hand quantity', () => {
    const s = applyReceiptAtAverage(empty, '20').next; // free-package stock with no cost
    expect(s.totalValue).toBe('0.0000');
    const r = applyRevaluation(s, '1200');
    expect(r.valueChange).toBe('24000.0000');
    expect(r.next.averageCost).toBe('1200.00000000');
  });
});

describe('negative stock policy', () => {
  it('blocks overselling by default', () => {
    expect(canIssue('2', '3', { allowNegativeStock: false })).toBe(false);
    expect(canIssue('3', '3', { allowNegativeStock: false })).toBe(true);
    expect(canIssue('2', '3', { allowNegativeStock: true })).toBe(true);
  });
});
