import { code128Svg, encodable } from './code128';

/** A label to print: what it says and the code its barcode holds. */
export interface LabelItem { name: string; price: string | null; code: string; copies: number }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * A printable page of product labels, one label per page of `width` × `height` mm: label printers installed
 * on the computer (Zebra, Xprinter, TSC, Brother …) take each page as one label, through the print dialog.
 */
export function labelsHtml(items: LabelItem[], size: { width: number; height: number }, title = 'Labels') {
  const labels = items.flatMap((it) => Array.from({ length: Math.max(0, Math.min(500, it.copies)) }, () => it));
  const body = labels
    .map((it) => `<div class="label"><div class="name">${esc(it.name)}</div>${it.price ? `<div class="price">${esc(it.price)}</div>` : ''}${encodable(it.code) ? `<div class="bc">${code128Svg(it.code)}</div><div class="code">${esc(it.code)}</div>` : ''}</div>`)
    .join('');
  const { width: w, height: h } = size;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: ${w}mm ${h}mm; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: #000; }
.label { width: ${w}mm; height: ${h}mm; padding: 1.5mm 2mm; display: flex; flex-direction: column; overflow: hidden; page-break-after: always; break-after: page; }
.name { font-size: ${Math.max(7, Math.min(11, h / 3.2))}pt; font-weight: 600; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
.price { font-size: ${Math.max(9, Math.min(16, h / 2.2))}pt; font-weight: 800; }
.bc { flex: 1; min-height: 6mm; margin-top: 0.8mm; }
.bc svg { width: 100%; height: 100%; display: block; }
.code { font-size: 7pt; text-align: center; letter-spacing: 0.05em; }
@media screen { body { background: #eee; padding: 8px; } .label { background: #fff; margin: 0 auto 8px; box-shadow: 0 1px 3px rgba(0,0,0,.3); } }
</style></head><body>${body}</body></html>`;
}
