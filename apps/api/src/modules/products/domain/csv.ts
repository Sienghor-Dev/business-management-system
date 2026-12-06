/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export { csvCell, toCsv } from '@bms/shared';

export const PRODUCT_CSV_COLUMNS = ['name', 'sku', 'barcode', 'category', 'unit', 'selling_price', 'min_stock', 'track_inventory', 'product_type', 'description', 'currency'] as const;

export interface ProductCsvRow {
  line: number;
  name: string;
  sku: string;
  barcode: string | null;
  categoryPath: string[] | null;
  unit: string | null;
  sellingPrice: string;
  minStock: string;
  trackInventory: boolean;
  productType: 'stock' | 'service';
  description: string | null;
  /** Price currency (e.g. USD); empty = the base currency. */
  currency: string | null;
}

export interface CsvRowError {
  line: number;
  message: string;
}

const DECIMAL = /^\d{1,15}(\.\d{1,6})?$/;

export function parseProductCsv(text: string): { rows: ProductCsvRow[]; errors: CsvRowError[] } {
  const table = parseCsv(text);
  if (!table.length) return { rows: [], errors: [{ line: 1, message: 'The file is empty' }] };
  const header = table[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const idx = (c: string) => header.indexOf(c);
  const missing = ['name', 'sku', 'selling_price'].filter((c) => idx(c) < 0);
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Missing required column(s): ${missing.join(', ')}` }] };
  const rows: ProductCsvRow[] = [];
  const errors: CsvRowError[] = [];
  const seen = new Set<string>();
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (c: string) => (idx(c) >= 0 ? (cells[idx(c)] ?? '').trim() : '');
    const name = get('name');
    const sku = get('sku');
    const price = get('selling_price').replace(/,/g, '') || '0';
    const min = get('min_stock').replace(/,/g, '') || '0';
    const track = get('track_inventory').toLowerCase();
    const type = get('product_type').toLowerCase() || 'stock';
    const problems: string[] = [];
    if (!name) problems.push('name is required');
    if (name.length > 200) problems.push('name is too long');
    if (!sku) problems.push('sku is required');
    else if (!/^[A-Za-z0-9._\-/]{1,64}$/.test(sku)) problems.push('sku may contain letters, numbers and . _ - / only');
    if (sku && seen.has(sku.toLowerCase())) problems.push(`duplicate sku "${sku}" in file`);
    if (!DECIMAL.test(price)) problems.push('selling_price must be a non-negative number');
    if (!DECIMAL.test(min)) problems.push('min_stock must be a non-negative number');
    if (track && !['yes', 'no', 'true', 'false', '1', '0', 'y', 'n'].includes(track)) problems.push('track_inventory must be yes or no');
    if (!['stock', 'service'].includes(type)) problems.push('product_type must be stock or service');
    const currency = get('currency').toUpperCase();
    if (currency && !/^[A-Z]{3}$/.test(currency)) problems.push('currency must be a code such as KHR or USD');
    if (problems.length) {
      errors.push({ line, message: problems.join('; ') });
      return;
    }
    seen.add(sku.toLowerCase());
    const category = get('category');
    rows.push({
      line,
      name,
      sku,
      barcode: get('barcode') || null,
      categoryPath: category ? category.split('>').map((s) => s.trim()).filter(Boolean) : null,
      unit: get('unit').toLowerCase() || null,
      sellingPrice: price,
      minStock: min,
      trackInventory: type === 'service' ? false : !['no', 'false', '0', 'n'].includes(track),
      productType: type as 'stock' | 'service',
      description: get('description') || null,
      currency: currency || null,
    });
  });
  return { rows, errors };
}
