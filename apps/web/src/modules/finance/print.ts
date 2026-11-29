import { toCsv } from '@bms/shared';

/** Download rows as a UTF-8 CSV (BOM for Excel; Khmer text safe). */
export function toCsvDownload(filename: string, headers: string[], rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob([`\uFEFF${toCsv(headers, rows)}`], { type: 'text/csv;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
