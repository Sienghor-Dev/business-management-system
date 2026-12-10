import { CURRENCIES, dec } from '@bms/shared';

/** Money as a receipt shows it: "16,000 ៛", "$4.50". */
export function money(amount: string, currency: string) {
  const def = CURRENCIES[currency];
  const d = def?.decimals ?? 2;
  const n = new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(dec(amount).toFixed(d)));
  return currency === 'USD' ? `$${n}` : `${n} ${def?.symbol ?? currency}`;
}

interface ReceiptLike {
  business: { name: string };
  footer: string;
  timezone: string;
  sale: {
    saleNo: string; completedAt: Date | string | null; currency: string; discountTotal: string; taxTotal: string; total: string; tipAmount?: string;
    lines: { productName: string; quantity: string; lineTotal: string; options?: { groupName: string; optionName: string }[] }[];
    payments: { method: string; amount: string; currency?: string | null }[];
    change?: { amount: string; currency: string }[];
  };
}

const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', qr: 'KHQR', credit: 'Pay later', other: 'Other' };

/** A receipt as plain text for a chat message (Telegram). */
export function receiptText(r: ReceiptLike) {
  const s = r.sale;
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: r.timezone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(s.completedAt ?? Date.now()));
  const qty = (q: string) => Number(q).toLocaleString('en-US', { maximumFractionDigits: 3 });
  const lines = s.lines.map((l) => `${qty(l.quantity)} × ${l.productName}${l.options?.length ? ` (${l.options.map((o) => o.optionName).join(', ')})` : ''}  ${money(l.lineTotal, s.currency)}`);
  const out = [r.business.name, `Receipt ${s.saleNo} · ${when}`, '', ...lines, ''];
  if (Number(s.discountTotal)) out.push(`Discount  −${money(s.discountTotal, s.currency)}`);
  if (Number(s.taxTotal)) out.push(`Tax  ${money(s.taxTotal, s.currency)}`);
  out.push(`Total  ${money(s.total, s.currency)}`);
  if (s.tipAmount && Number(s.tipAmount)) out.push(`Tip  ${money(s.tipAmount, s.currency)}`);
  const paid = s.payments.filter((p) => Number(p.amount)).map((p) => `${METHOD[p.method] ?? p.method} ${money(p.amount, p.currency ?? s.currency)}`);
  if (paid.length) out.push(`Paid  ${paid.join(' + ')}`);
  const change = (s.change ?? []).filter((c) => Number(c.amount)).map((c) => money(c.amount, c.currency));
  if (change.length) out.push(`Change  ${change.join(' + ')}`);
  out.push('', r.footer);
  return out.join('\n');
}
