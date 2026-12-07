import { isIsoDate } from '@bms/shared';
import { parseCsv, type CsvRowError } from '../../products/domain/csv';

export const CUSTOMER_CSV_COLUMNS = ['name', 'phone', 'email', 'birthday', 'tags', 'notes', 'code', 'address', 'tax_id'] as const;

export interface CustomerCsvRow {
  line: number;
  name: string;
  phone: string | null;
  email: string | null;
  birthday: string | null;
  tags: string[];
  notes: string | null;
  code: string | null;
  address: string | null;
  taxId: string | null;
}

/** Digits (and a leading +) only, so "012 345 678" and "012-345-678" are the same number. */
export const phoneKey = (phone: string | null | undefined) => {
  const p = (phone ?? '').trim();
  return (p.startsWith('+') ? '+' : '') + p.replace(/\D/g, '');
};
/** The same key in SQL, for a `phone` column. */
export const PHONE_KEY_SQL = (col: string) => `(CASE WHEN btrim(${col}) LIKE '+%' THEN '+' ELSE '' END || regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'))`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Tags are separated by commas or semicolons in a cell. */
export const splitTags = (cell: string) => [...new Set(cell.split(/[;,]/).map((t) => t.trim()).filter(Boolean))];

export function parseCustomerCsv(text: string): { rows: CustomerCsvRow[]; errors: CsvRowError[] } {
  const table = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (!table.length) return { rows: [], errors: [{ line: 1, message: 'The file is empty' }] };
  const header = table[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const idx = (c: string) => header.indexOf(c);
  if (idx('name') < 0) return { rows: [], errors: [{ line: 1, message: 'Missing required column: name' }] };
  const rows: CustomerCsvRow[] = [];
  const errors: CsvRowError[] = [];
  const phones = new Map<string, number>();
  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const get = (c: string) => (idx(c) >= 0 ? (cells[idx(c)] ?? '').trim() : '');
    const name = get('name');
    const phone = get('phone');
    const email = get('email');
    const birthday = get('birthday');
    const tags = splitTags(get('tags'));
    const problems: string[] = [];
    if (!name) problems.push('name is required');
    if (name.length > 200) problems.push('name is too long');
    if (phone.length > 40) problems.push('phone is too long');
    const key = phoneKey(phone);
    if (key && phones.has(key)) problems.push(`phone ${phone} is also on line ${phones.get(key)}`);
    if (email && !EMAIL.test(email)) problems.push('email is not valid');
    if (birthday && !isIsoDate(birthday)) problems.push('birthday must be a date like 1990-05-31');
    if (tags.length > 20 || tags.some((t) => t.length > 40)) problems.push('too many or too long tags');
    if (get('notes').length > 2000) problems.push('notes are too long');
    if (problems.length) {
      errors.push({ line, message: problems.join('; ') });
      return;
    }
    if (key) phones.set(key, line);
    rows.push({
      line, name, tags,
      phone: phone || null,
      email: email || null,
      birthday: birthday || null,
      notes: get('notes') || null,
      code: get('code') || null,
      address: get('address') || null,
      taxId: get('tax_id') || null,
    });
  });
  return { rows, errors };
}
