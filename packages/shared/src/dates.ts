export const DEFAULT_TIMEZONE = 'Asia/Phnom_Penh';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

/** Offset of `timeZone` from UTC at the given instant, in minutes. */
export function timezoneOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - instant.getTime()) / 60000);
}

/** The business-local calendar date (YYYY-MM-DD) of a UTC instant. */
export function toBusinessDate(instant: Date, timeZone = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

/** UTC instant at which the given business-local date starts. */
export function startOfBusinessDay(date: string, timeZone = DEFAULT_TIMEZONE): Date {
  if (!isIsoDate(date)) throw new RangeError(`Invalid date: ${date}`);
  const guess = new Date(`${date}T00:00:00Z`);
  const offset = timezoneOffsetMinutes(guess, timeZone);
  const candidate = new Date(guess.getTime() - offset * 60000);
  // Re-check offset at the candidate instant (handles DST transitions).
  const offset2 = timezoneOffsetMinutes(candidate, timeZone);
  return offset2 === offset ? candidate : new Date(guess.getTime() - offset2 * 60000);
}

/** Half-open UTC range [from, to) covering business-local dates from..to inclusive. */
export function businessDateRange(from: string, to: string, timeZone = DEFAULT_TIMEZONE): { start: Date; end: Date } {
  return { start: startOfBusinessDay(from, timeZone), end: startOfBusinessDay(addDays(to, 1), timeZone) };
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function monthRange(year: number, month: number): { from: string; to: string } {
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from, to: `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}
