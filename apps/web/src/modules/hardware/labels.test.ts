import { describe, expect, it } from 'vitest';
import { labelsHtml } from './labels';

describe('labels', () => {
  it('prints one page per label at the chosen size, with a barcode when the code allows', () => {
    const html = labelsHtml([{ name: 'Rice <5kg>', price: '25,000 ៛', code: 'RICE-5', copies: 2 }, { name: 'Tea', price: null, code: 'តែ', copies: 1 }], { width: 50, height: 30 });
    expect(html).toContain('@page { size: 50mm 30mm; margin: 0; }');
    expect(html.match(/class="label"/g)).toHaveLength(3);
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain('Rice &lt;5kg&gt;');
    expect(html).not.toContain('<5kg>');
  });
});
