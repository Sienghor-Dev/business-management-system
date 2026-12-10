import { formatDateTime, formatMoney, formatQuantity } from '@bms/ui';
import { add, dec, mul, sub } from '@bms/shared';
import type { KitchenTicket, ReceiptData } from '@/app/types';
import type { OfflineReceipt } from '../sales/offline/queue';
import { optionLabel } from '../sales/option-label';
import type { PrintDoc } from './print-doc';

/** The printouts: what the receipt printer and kitchen printers print, line by line (see print-doc). */

const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', qr: 'KHQR', credit: 'On account', other: 'Other' };
const signed = (amount: string, currency: string) => `${Number(amount) > 0 ? '+' : '−'}${formatMoney(String(Math.abs(Number(amount))), currency)}`;

/** A sale's receipt, as the receipt on screen shows it. */
export function receiptDoc(r: ReceiptData): PrintDoc {
  const s = r.sale;
  const cur = s.currency;
  const doc: PrintDoc = [{ t: 'text', text: r.business.name, align: 'center', size: 'large', bold: true }];
  if (r.business.legalName && r.business.legalName !== r.business.name) doc.push({ t: 'text', text: r.business.legalName, align: 'center' });
  if (r.business.address) doc.push({ t: 'text', text: r.business.address, align: 'center' });
  if (r.business.phone) doc.push({ t: 'text', text: `Tel ${r.business.phone}`, align: 'center' });
  if (r.business.taxId) doc.push({ t: 'text', text: `VATTIN ${r.business.taxId}`, align: 'center' });
  if (r.header) doc.push({ t: 'gap' }, { t: 'text', text: r.header, align: 'center' });
  doc.push({ t: 'rule' });
  doc.push({ t: 'row', left: s.saleNo, right: formatDateTime(s.completedAt, r.timezone) });
  doc.push({ t: 'row', left: `Cashier: ${s.cashierName}`, right: s.locationName });
  if (s.bill) doc.push({ t: 'text', text: s.bill.label, bold: true, size: 'large' });
  if (s.status === 'voided') doc.push({ t: 'text', text: `VOIDED — ${s.voidReason ?? ''}`, bold: true, invert: true });
  doc.push({ t: 'rule' });
  for (const l of s.lines) {
    doc.push({ t: 'row', left: l.productName, right: formatMoney(l.lineTotal, cur), bold: true });
    if (l.options?.length) doc.push({ t: 'text', text: l.options.map((o) => (Number(o.priceDelta) ? `${optionLabel(o.groupName, o.optionName)} ${signed(o.priceDelta, cur)}` : optionLabel(o.groupName, o.optionName))).join(' · ') });
    if (l.note) doc.push({ t: 'text', text: `“${l.note}”` });
    let qty = `${formatQuantity(l.quantity)} × ${formatMoney(l.unitPrice, cur)}`;
    if (l.priceCurrency && l.originalUnitPrice) qty += ` (${formatMoney(l.originalUnitPrice, l.priceCurrency)})`;
    if (Number(l.discountAmount)) qty += ` · −${formatMoney(l.discountAmount, cur)}`;
    doc.push({ t: 'text', text: qty });
    if (l.promotionName) doc.push({ t: 'text', text: `${l.promotionName}: −${formatMoney(l.promotionDiscount, cur)}` });
    doc.push({ t: 'gap', px: 4 });
  }
  doc.push({ t: 'rule' });
  doc.push({ t: 'row', left: 'Subtotal', right: formatMoney(s.subtotal, cur) });
  const discount = sub(s.discountTotal, s.loyaltyDiscount ?? 0);
  if (Number(discount)) doc.push({ t: 'row', left: 'Discount', right: `−${formatMoney(discount.toString(), cur)}` });
  if (Number(s.loyaltyDiscount)) doc.push({ t: 'row', left: `Points used (${s.loyaltyPointsRedeemed})`, right: `−${formatMoney(s.loyaltyDiscount!, cur)}` });
  if (Number(s.taxTotal)) doc.push({ t: 'row', left: `VAT${s.pricesIncludeTax ? ' (included)' : ''}`, right: formatMoney(s.taxTotal, cur) });
  doc.push({ t: 'row', left: 'Total', right: formatMoney(s.total, cur), size: 'large', bold: true });
  if (Number(s.tipAmount)) doc.push({ t: 'row', left: 'Tip', right: formatMoney(s.tipAmount!, cur) }, { t: 'row', left: 'Paid with tip', right: formatMoney(add(s.total, s.tipAmount!).toFixed(4), cur), bold: true });
  if (s.totalInSecond && s.secondCurrency && s.secondRate) {
    const rate = s.secondCurrency === 'USD' ? `1 USD = ${formatMoney(s.secondRate, cur)}` : `1 ${cur} = ${formatMoney(dec(1).div(s.secondRate).round(2).toString(), s.secondCurrency)}`;
    doc.push({ t: 'row', left: `Total in ${s.secondCurrency}`, right: formatMoney(s.totalInSecond, s.secondCurrency), bold: true }, { t: 'text', text: rate });
  }
  for (const p of s.payments) {
    const name = `${METHOD[p.method] ?? p.method}${p.currency !== cur ? ` (${formatMoney(p.amount, p.currency)})` : ''}`;
    doc.push({ t: 'row', left: name, right: formatMoney(p.currency === cur ? p.amount : mul(p.amount, p.exchangeRate).toFixed(4), cur) });
  }
  if (s.change?.length) doc.push({ t: 'row', left: 'Change', right: s.change.map((c) => formatMoney(c.amount, c.currency)).join(' + ') });
  else if (Number(s.changeDue)) doc.push({ t: 'row', left: 'Change', right: formatMoney(s.changeDue, cur) });
  if (Number(s.refundedTotal)) doc.push({ t: 'row', left: 'Refunded', right: `−${formatMoney(s.refundedTotal, cur)}` });
  if (s.loyaltyPointsEarned && s.status === 'completed') doc.push({ t: 'gap' }, { t: 'text', text: `You earned ${s.loyaltyPointsEarned.toLocaleString()} point${s.loyaltyPointsEarned === 1 ? '' : 's'}`, align: 'center', bold: true });
  doc.push({ t: 'rule' }, { t: 'text', text: r.footer, align: 'center' }, { t: 'gap' });
  return doc;
}

/** The receipt of a sale kept on the device (offline): a provisional number until it syncs. */
export function offlineReceiptDoc(r: OfflineReceipt, businessName: string, timezone: string): PrintDoc {
  const cur = r.currency;
  const doc: PrintDoc = [
    { t: 'text', text: businessName, align: 'center', size: 'large', bold: true },
    { t: 'text', text: `Offline receipt ${r.ref}`, align: 'center' },
    { t: 'text', text: `${formatDateTime(r.soldAt, timezone)} · ${r.cashierName}`, align: 'center' },
  ];
  if (r.customerName) doc.push({ t: 'text', text: `Customer: ${r.customerName}`, align: 'center' });
  doc.push({ t: 'rule' });
  for (const l of r.lines) {
    doc.push({ t: 'row', left: l.name, right: formatMoney(l.lineTotal, cur), bold: true });
    if (l.options) doc.push({ t: 'text', text: l.options });
    if (l.note) doc.push({ t: 'text', text: `“${l.note}”` });
    doc.push({ t: 'text', text: `${formatQuantity(l.quantity)} × ${formatMoney(l.unitPrice, cur)}${Number(l.discount) ? ` · −${formatMoney(l.discount, cur)}` : ''}` });
    if (l.promotionName) doc.push({ t: 'text', text: l.promotionName });
    doc.push({ t: 'gap', px: 4 });
  }
  doc.push({ t: 'rule' }, { t: 'row', left: 'Subtotal', right: formatMoney(r.subtotal, cur) });
  if (Number(r.discountTotal)) doc.push({ t: 'row', left: 'Discount', right: `−${formatMoney(r.discountTotal, cur)}` });
  if (Number(r.taxTotal)) doc.push({ t: 'row', left: 'VAT', right: formatMoney(r.taxTotal, cur) });
  doc.push({ t: 'row', left: 'Total', right: formatMoney(r.total, cur), size: 'large', bold: true });
  if (r.totalInSecond && r.secondCurrency) doc.push({ t: 'row', left: `Total in ${r.secondCurrency}`, right: formatMoney(r.totalInSecond, r.secondCurrency) });
  for (const p of r.payments) doc.push({ t: 'row', left: METHOD[p.method] ?? p.method, right: formatMoney(p.amount, p.currency) });
  if (r.change.length) doc.push({ t: 'row', left: 'Change', right: r.change.map((c) => formatMoney(c.amount, c.currency)).join(' + ') });
  doc.push({ t: 'rule' }, { t: 'text', text: 'Made offline. The sale number is given when the till reconnects.', align: 'center' }, { t: 'gap' });
  return doc;
}

/** A kitchen ticket: big and plain, read from across the kitchen. A void ticket says so in reverse print. */
export function ticketDoc(t: KitchenTicket, timezone: string, reprint = false): PrintDoc {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(t.createdAt));
  const doc: PrintDoc = [];
  if (t.kind === 'void') doc.push({ t: 'text', text: 'VOID: DO NOT MAKE', align: 'center', size: 'large', bold: true, invert: true }, { t: 'gap', px: 6 });
  doc.push({ t: 'text', text: t.label, size: 'xl', bold: true });
  doc.push({ t: 'row', left: t.stationName, right: `${time}${reprint ? ' · again' : ''}` });
  doc.push({ t: 'rule' });
  for (const i of t.items) {
    doc.push({ t: 'text', text: `${formatQuantity(i.quantity)} × ${i.name}`, size: 'large', bold: true });
    if (i.options.length) doc.push({ t: 'text', text: `   ${i.options.join(', ')}`, size: 'large' });
    if (i.note) doc.push({ t: 'text', text: `   “${i.note}”`, size: 'large', bold: true });
    doc.push({ t: 'gap', px: 6 });
  }
  doc.push({ t: 'rule' }, { t: 'gap' });
  return doc;
}

/** A test page: the paper width, a line of each size, Khmer and the riel sign. */
export function testDoc(printerName: string, paper: number): PrintDoc {
  return [
    { t: 'text', text: 'Test print', align: 'center', size: 'xl', bold: true },
    { t: 'text', text: `${printerName} · ${paper} mm paper`, align: 'center' },
    { t: 'rule' },
    { t: 'row', left: 'Croissant', right: formatMoney('5000', 'KHR') },
    { t: 'row', left: 'Iced latte', right: formatMoney('2.50', 'USD') },
    { t: 'text', text: 'សូមអរគុណ! Thank you!', align: 'center', size: 'large', bold: true },
    { t: 'rule' },
    { t: 'text', text: 'If this page is cut cleanly and the rule above reaches both edges, the printer is ready.', align: 'center' },
    { t: 'gap' },
  ];
}
