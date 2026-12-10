import { code128Svg, encodable } from './code128';
import { asEan13, ean13Svg } from './ean13';

/** A label to print: what it says and the code its barcode holds. */
export interface LabelItem { name: string; price: string | null; code: string; copies: number }

/** A sheet of sticker labels for an ordinary (A4) printer, in millimetres. */
export interface LabelSheet { id: string; name: string; cols: number; rows: number; width: number; height: number; top: number; left: number; colGap: number; rowGap: number }

/** The common A4 sticker sheets (the Avery/Tanex sizes sold in stationery shops), and gapless 3 × 8. */
export const LABEL_SHEETS: LabelSheet[] = [
  { id: 'a4-65', name: '65 per sheet · 38 × 21 mm', cols: 5, rows: 13, width: 38.1, height: 21.2, top: 10.7, left: 4.7, colGap: 2.5, rowGap: 0 },
  { id: 'a4-40', name: '40 per sheet · 46 × 25 mm', cols: 4, rows: 10, width: 45.7, height: 25.4, top: 21.5, left: 9.7, colGap: 2.6, rowGap: 0 },
  { id: 'a4-24', name: '24 per sheet · 64 × 34 mm', cols: 3, rows: 8, width: 63.5, height: 33.9, top: 12.9, left: 7.2, colGap: 2.5, rowGap: 0 },
  { id: 'a4-21', name: '21 per sheet · 64 × 38 mm', cols: 3, rows: 7, width: 63.5, height: 38.1, top: 15.1, left: 7.2, colGap: 2.5, rowGap: 0 },
  { id: 'a4-24-flat', name: '24 per sheet · 70 × 37 mm, no gaps', cols: 3, rows: 8, width: 70, height: 37, top: 0.5, left: 0, colGap: 0, rowGap: 0 },
];

/** Where labels go: one per page on a label printer, or on A4 sticker sheets (after `skip` used labels). */
export type LabelLayout = { kind: 'roll'; width: number; height: number } | { kind: 'sheet'; sheet: LabelSheet; skip: number };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** EAN-13 (and UPC-A) codes print as EAN-13 with their digits; anything else as Code 128. */
export const printable = (code: string) => !!asEan13(code) || encodable(code);
function barcode(code: string) {
  const ean = asEan13(code);
  if (ean) return `<div class="bc bc--ean">${ean13Svg(ean)}</div>`;
  if (encodable(code)) return `<div class="bc">${code128Svg(code)}</div><div class="code">${esc(code)}</div>`;
  return '';
}

/**
 * A printable page of product labels. On a label printer installed on the computer (Zebra, Xprinter, TSC,
 * Brother …) each page is one label of `width` × `height` mm; on an A4 printer the labels fill sticker sheets.
 */
export function labelsHtml(items: LabelItem[], layout: LabelLayout, title = 'Labels') {
  const labels = items.flatMap((it) => Array.from({ length: Math.max(0, Math.min(500, it.copies)) }, () => it));
  const one = (it: LabelItem) => `<div class="label"><div class="name">${esc(it.name)}</div>${it.price ? `<div class="price">${esc(it.price)}</div>` : ''}${barcode(it.code)}</div>`;
  const { width: w, height: h } = layout.kind === 'roll' ? layout : layout.sheet;
  let page: string;
  let body: string;
  if (layout.kind === 'roll') {
    page = `@page { size: ${w}mm ${h}mm; margin: 0; }
.label { page-break-after: always; break-after: page; }
@media screen { body { background: #eee; padding: 8px; } .label { background: #fff; margin: 0 auto 8px; box-shadow: 0 1px 3px rgba(0,0,0,.3); } }`;
    body = labels.map(one).join('');
  } else {
    const s = layout.sheet;
    const per = s.cols * s.rows;
    const skip = Math.max(0, Math.min(per - 1, Math.floor(layout.skip)));
    const cells = [...Array.from({ length: skip }, () => '<div class="label label--used"></div>'), ...labels.map(one)];
    const sheets: string[] = [];
    for (let i = 0; i < cells.length; i += per) sheets.push(`<div class="sheet">${cells.slice(i, i + per).join('')}</div>`);
    page = `@page { size: A4; margin: 0; }
.sheet { width: 210mm; height: 297mm; padding: ${s.top}mm 0 0 ${s.left}mm; display: grid; grid-template-columns: repeat(${s.cols}, ${w}mm); grid-auto-rows: ${h}mm; column-gap: ${s.colGap}mm; row-gap: ${s.rowGap}mm; align-content: start; overflow: hidden; page-break-after: always; break-after: page; }
.sheet:last-child { page-break-after: auto; break-after: auto; }
@media screen { body { background: #eee; padding: 8px; } .sheet { background: #fff; margin: 0 auto 8px; box-shadow: 0 1px 3px rgba(0,0,0,.3); } .label { outline: 1px dashed #ccc; } }`;
    body = sheets.join('');
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
${page}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: #000; }
.label { width: ${w}mm; height: ${h}mm; padding: 1.5mm 2mm; display: flex; flex-direction: column; overflow: hidden; }
.name { font-size: ${Math.max(7, Math.min(11, h / 3.2))}pt; font-weight: 600; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
.price { font-size: ${Math.max(9, Math.min(16, h / 2.2))}pt; font-weight: 800; }
.bc { flex: 1; min-height: 6mm; margin-top: 0.8mm; }
.bc svg { width: 100%; height: 100%; display: block; }
.code { font-size: 7pt; text-align: center; letter-spacing: 0.05em; }
</style></head><body>${body}</body></html>`;
}
