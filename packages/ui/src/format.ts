import { CURRENCIES } from '@bms/shared';

const LOCALE = 'en-US';
type NumLike = string | number | null | undefined;

/** Intl.NumberFormat accepts decimal strings exactly (no float conversion). */
const asIntl = (v: NumLike) => (v === null || v === undefined || v === '' ? 0 : v) as unknown as number;

export function formatMoney(amount: NumLike, currency = 'KHR', opts: { compact?: boolean; sign?: boolean } = {}): string {
  const def = CURRENCIES[currency];
  const decimals = def?.decimals ?? 2;
  const n = new Intl.NumberFormat(LOCALE, {
    minimumFractionDigits: opts.compact ? 0 : decimals,
    maximumFractionDigits: opts.compact ? 1 : decimals,
    notation: opts.compact ? 'compact' : 'standard',
    signDisplay: opts.sign ? 'exceptZero' : 'auto',
  }).format(asIntl(amount));
  if (currency === 'KHR') return `${n} ៛`;
  if (currency === 'USD') return n.startsWith('-') ? `-$${n.slice(1)}` : `$${n}`;
  return `${n} ${def?.symbol ?? currency}`;
}

export function formatNumber(value: NumLike, maxDecimals = 2): string {
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: maxDecimals }).format(asIntl(value));
}

/** Quantities: drop trailing zeros (17.000000 → 17). */
export function formatQuantity(value: NumLike): string {
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 6 }).format(asIntl(value));
}

export function formatPercent(value: NumLike, decimals = 1): string {
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: decimals }).format(asIntl(value))}%`;
}

export function formatDate(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return '—';
  // Plain dates (YYYY-MM-DD) are calendar dates — never shift them by timezone.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, m! - 1, d!)));
  }
  return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeZone }).format(new Date(value));
}

export function formatDateTime(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));
}

export function formatTime(value: string | Date | null | undefined, timeZone?: string): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short', timeZone }).format(new Date(value));
}

export function formatRelative(value: string | Date): string {
  const diff = (new Date(value).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?';
}
