import { describe, expect, it } from 'vitest';
import { LABEL_SHEETS, labelsHtml } from './labels';

describe('labels', () => {
  it('prints one page per label at the chosen size, with a barcode when the code allows', () => {
    const html = labelsHtml([{ name: 'Rice <5kg>', price: '25,000 ៛', code: 'RICE-5', copies: 2 }, { name: 'Tea', price: null, code: 'តែ', copies: 1 }], { kind: 'roll', width: 50, height: 30 });
    expect(html).toContain('@page { size: 50mm 30mm; margin: 0; }');
    expect(html.match(/class="label"/g)).toHaveLength(3);
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain('Rice &lt;5kg&gt;');
    expect(html).not.toContain('<5kg>');
  });

  it('draws EAN-13 and UPC-A codes as EAN-13, with their digits in the barcode', () => {
    const html = labelsHtml([{ name: 'Water', price: null, code: '2000123456782', copies: 1 }, { name: 'Soda', price: null, code: '036000291452', copies: 1 }], { kind: 'roll', width: 50, height: 30 });
    expect(html.match(/class="bc bc--ean"/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Barcode 0036000291452"');
    expect(html).not.toContain('class="code"');
  });

  it('fills A4 sticker sheets, after the labels already used', () => {
    const sheet = LABEL_SHEETS.find((s) => s.id === 'a4-24')!;
    const html = labelsHtml([{ name: 'Rice', price: null, code: 'RICE', copies: 30 }], { kind: 'sheet', sheet, skip: 4 });
    expect(html).toContain('@page { size: A4; margin: 0; }');
    expect(html).toContain('grid-template-columns: repeat(3, 63.5mm)');
    expect(html.match(/class="sheet"/g)).toHaveLength(2);
    expect(html.match(/label--used/g)).toHaveLength(4);
    expect(html.match(/class="label"/g)).toHaveLength(30);
  });

  it('every sheet fits on A4', () => {
    for (const s of LABEL_SHEETS) {
      expect(s.left * 2 + s.cols * s.width + (s.cols - 1) * s.colGap, s.id).toBeLessThanOrEqual(210.1);
      expect(s.top + s.rows * s.height + (s.rows - 1) * s.rowGap, s.id).toBeLessThanOrEqual(297);
    }
  });
});
