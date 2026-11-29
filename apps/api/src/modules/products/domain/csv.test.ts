import { describe, expect, it } from 'vitest';
import { csvCell, parseCsv, parseProductCsv } from './csv';

describe('csv', () => {
  it('parses quoted fields, escaped quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
  it('neutralizes formula injection on export', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-12.5')).toBe('-12.5');
  });
  it('validates product rows and reports line numbers', () => {
    const { rows, errors } = parseProductCsv(
      'Name,SKU,Selling Price,Category,Track Inventory\nCoca-Cola 330ml,COKE-330,2500,Drinks > Soft Drinks,yes\n,BAD,abc,,maybe\nWater,COKE-330,1000,,\n',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.categoryPath).toEqual(['Drinks', 'Soft Drinks']);
    expect(errors.map((e) => e.line)).toEqual([3, 4]);
    expect(errors[1]!.message).toMatch(/duplicate sku/);
  });
  it('requires core columns', () => {
    expect(parseProductCsv('name,price\nA,1').errors[0]!.message).toMatch(/sku, selling_price/);
  });
});
