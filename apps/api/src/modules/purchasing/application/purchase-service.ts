import type { tables, DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, NotFoundError, allocate, dec, gt, mul, neg, round, sub, sum, toMoney, toQuantity } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { applyStockMovements } from '../../inventory/application/stock-ledger';
import { findExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { effectiveRates } from '../../tax/infrastructure/tax-rate-resolver';
import { PostingService, type PostingLine } from '../../finance/application/posting-service';
import { paymentStatus, recordBillPayment } from '../../finance/application/payables';
import { calculatePurchase } from '../domain/purchase-calculator';
import { PurchaseRepository, type PurchaseListQuery } from '../infrastructure/purchase-repository';

interface PurchaseInput {
  supplierId: string; locationId?: string; supplierInvoiceNo?: string | null; purchaseDate: string; dueDate?: string | null;
  currency?: string; exchangeRate?: string; pricesIncludeTax: boolean; notes?: string | null;
  lines: { productId: string; description?: string | null; quantity: string; unitCost: string; discountAmount: string; taxCodeId?: string | null }[];
  additionalCosts: { description: string; amount: string }[];
}

export class PurchaseService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new PurchaseRepository(db, this.orgId);
  }

  private lock(tx: DbExecutor, id: string) {
    return this.repo(tx).lock(id);
  }

  /** Validate references and compute every amount server-side. */
  private async compute(tx: DbExecutor, input: PurchaseInput) {
    const repo = this.repo(tx);
    const supplier = await repo.findSupplier(input.supplierId);
    if (!supplier) throw new NotFoundError('Supplier');
    if (!supplier.active) throw new BusinessRuleError(`Supplier "${supplier.name}" is inactive`);
    const location = await resolveLocation(tx, this.orgId, input.locationId);
    const productIds = [...new Set(input.lines.map((l) => l.productId))];
    const products = await repo.findProducts(productIds);
    for (const l of input.lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p) throw new NotFoundError('Product');
      if (p.hasVariants) throw new BusinessRuleError(`Choose a variant of "${p.name}"`);
      if (p.productType !== 'stock' || !p.trackInventory) throw new BusinessRuleError(`"${p.name}" is not a stock-tracked product; record it as an expense instead`);
    }
    const base = this.scope.tenant.organization.baseCurrency;
    const currency = input.currency ?? base;
    const rate = currency === base ? '1' : (input.exchangeRate ?? (await findExchangeRate(tx, this.orgId, currency, base, input.purchaseDate)));
    const codeIds = [...new Set(input.lines.map((l) => l.taxCodeId).filter((x): x is string => !!x))];
    const codes = await repo.taxCodes(codeIds);
    if (codes.length !== codeIds.length) throw new NotFoundError('Tax code');
    const rates = await effectiveRates(tx, this.orgId, codeIds, input.purchaseDate);
    const totals = calculatePurchase(
      input.lines.map((l) => ({
        quantity: l.quantity, unitCost: l.unitCost, discountAmount: l.discountAmount,
        taxRate: l.taxCodeId ? (rates.get(l.taxCodeId) ?? '0') : '0',
        taxRecoverable: l.taxCodeId ? (codes.find((c) => c.id === l.taxCodeId)?.inputRecoverable ?? true) : true,
      })),
      input.additionalCosts.map((a) => a.amount),
      { pricesIncludeTax: input.pricesIncludeTax, exchangeRate: rate },
    );
    return { supplier, location, currency, rate, totals };
  }

  private async writeLines(tx: DbExecutor, purchaseId: string, input: PurchaseInput, totals: ReturnType<typeof calculatePurchase>) {
    await this.repo(tx).replaceLines(
      purchaseId,
      input.lines.map((l, i) => ({
        lineNo: i + 1, productId: l.productId, description: l.description ?? null,
        quantity: toQuantity(l.quantity), unitCost: dec(l.unitCost).toFixed(8), discountAmount: toMoney(l.discountAmount),
        taxCodeId: l.taxCodeId ?? null, taxRate: totals.lines[i]!.taxRate, taxAmount: totals.lines[i]!.taxAmount,
        netAmount: totals.lines[i]!.netAmount, lineTotal: totals.lines[i]!.lineTotal, allocatedAdditionalCost: totals.lines[i]!.allocatedAdditionalCost,
        landedUnitCostBase: totals.lines[i]!.landedUnitCostBase,
      })),
      input.additionalCosts.map((a) => ({ description: a.description, amount: toMoney(a.amount) })),
    );
  }

  async create(input: PurchaseInput) {
    const id = await this.scope.db.transaction(async (tx) => {
      const { location, currency, rate, totals } = await this.compute(tx, input);
      const purchaseNo = await nextDocumentNumber(tx, this.orgId, 'purchase');
      const p = await this.repo(tx).insert({
          purchaseNo, supplierId: input.supplierId, locationId: location.id, supplierInvoiceNo: input.supplierInvoiceNo ?? null,
          purchaseDate: input.purchaseDate, dueDate: input.dueDate ?? null, currency, exchangeRate: rate, pricesIncludeTax: input.pricesIncludeTax,
          subtotal: totals.subtotal, discountTotal: totals.discountTotal, additionalCostTotal: totals.additionalCostTotal, taxTotal: totals.taxTotal,
          total: totals.total, totalBase: totals.totalBase, balanceDue: totals.total, notes: input.notes ?? null, createdBy: this.scope.tenant.userId,
        });
      await this.writeLines(tx, p.id, input, totals);
      await audit(tx, this.scope, { action: 'purchase.created', entityType: 'purchase', entityId: p.id, summary: `Draft purchase ${purchaseNo} (${totals.total} ${currency})` });
      return p.id;
    });
    return this.get(id);
  }

  async update(id: string, input: PurchaseInput) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== 'draft') throw new BusinessRuleError('Only draft purchases can be edited');
      const { location, currency, rate, totals } = await this.compute(tx, input);
      await this.repo(tx).update(id, {
        supplierId: input.supplierId, locationId: location.id, supplierInvoiceNo: input.supplierInvoiceNo ?? null, purchaseDate: input.purchaseDate,
        dueDate: input.dueDate ?? null, currency, exchangeRate: rate, pricesIncludeTax: input.pricesIncludeTax, subtotal: totals.subtotal,
        discountTotal: totals.discountTotal, additionalCostTotal: totals.additionalCostTotal, taxTotal: totals.taxTotal, total: totals.total,
        totalBase: totals.totalBase, balanceDue: totals.total, notes: input.notes ?? null,
      });
      await this.writeLines(tx, id, input, totals);
      await audit(tx, this.scope, { action: 'purchase.updated', entityType: 'purchase', entityId: id, summary: `Draft purchase ${p.purchaseNo} updated` });
    });
    return this.get(id);
  }

  async cancel(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== 'draft') throw new BusinessRuleError('Posted purchases cannot be cancelled; record a purchase return instead');
      await this.repo(tx).update(id, { status: 'cancelled' });
      await audit(tx, this.scope, { action: 'purchase.cancelled', entityType: 'purchase', entityId: id, summary: `Purchase ${p.purchaseNo} cancelled` });
    });
    return this.get(id);
  }

  /** Receive goods into stock at their landed cost; returns the base value received. */
  private async receiveLines(tx: DbExecutor, p: typeof tables.purchases.$inferSelect, receipts: { lineId: string; quantity: string }[], note?: string | null) {
    if (!receipts.length) return { value: '0', receiptNo: null as string | null };
    const repo = this.repo(tx);
    const lines = await repo.lines(p.id);
    const receiptNo = await nextDocumentNumber(tx, this.orgId, 'purchase_receipt');
    const receipt = await repo.insertReceipt({ purchaseId: p.id, receiptNo, note: note ?? null, createdBy: this.scope.tenant.userId });
    const items = receipts.map((r) => {
      const l = lines.find((x) => x.id === r.lineId);
      if (!l) throw new NotFoundError('Purchase line');
      const remaining = sub(l.quantity, l.receivedQuantity);
      if (gt(r.quantity, remaining)) throw new BusinessRuleError(`Only ${remaining.toString()} remain to be received on line ${l.lineNo}`);
      return { l, quantity: r.quantity };
    });
    const results = await applyStockMovements(
      tx,
      this.scope,
      items.map(({ l, quantity }) => ({
        productId: l.productId, locationId: p.locationId, type: 'purchase_receipt' as const, quantity, cost: { kind: 'cost' as const, unitCost: l.landedUnitCostBase },
        reason: `Purchase ${p.purchaseNo}`, referenceType: 'purchase_receipt', referenceId: receipt.id, referenceNo: receiptNo,
      })),
    );
    for (const { l, quantity } of items) {
      await repo.setLineReceived(l.id, toQuantity(dec(l.receivedQuantity).plus(quantity)));
      await repo.setLastPurchaseCost(l.productId, toMoney(l.landedUnitCostBase));
    }
    await repo.insertReceiptLines(receipt.id, items.map(({ l, quantity }) => ({ purchaseLineId: l.id, productId: l.productId, quantity: toQuantity(quantity), unitCostBase: l.landedUnitCostBase })));
    const after = await repo.lines(p.id);
    const fully = after.every((l) => dec(l.receivedQuantity).gte(l.quantity));
    const any = after.some((l) => dec(l.receivedQuantity).gt(0));
    await repo.update(p.id, { receiptStatus: fully ? 'received' : any ? 'partial' : 'not_received' });
    return { value: toMoney(sum(results.map((r) => r.valueChange))), receiptNo, receiptId: receipt.id };
  }

  /** Post the bill: recognize the payable, receive goods (all, none or partial) and book input VAT. */
  async post(id: string, opts: { receive: 'all' | 'none' | 'partial'; lines?: { purchaseLineId: string; quantity: string }[] }) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== 'draft') throw new ConflictError(`Purchase ${p.purchaseNo} is already ${p.status}`);
      const lines = await this.repo(tx).lines(id);
      const codes = await this.repo(tx).taxCodes();
      const receipts = opts.receive === 'all' ? lines.map((l) => ({ lineId: l.id, quantity: l.quantity })) : opts.receive === 'partial' ? (opts.lines ?? []).map((x) => ({ lineId: x.purchaseLineId, quantity: x.quantity })) : [];
      const received = await this.receiveLines(tx, p, receipts);

      // Base-currency split of the payable: capitalized cost of all lines + recoverable VAT, allocated exactly to totalBase.
      const capitalized = lines.map((l) => toMoney(round(mul(l.landedUnitCostBase, l.quantity), 4)));
      const vat = lines.map((l) => {
        const code = codes.find((c) => c.id === l.taxCodeId);
        return code?.inputRecoverable === false ? '0' : toMoney(round(mul(l.taxAmount, p.exchangeRate), 4));
      });
      const parts = allocate(p.totalBase, [...capitalized, ...vat]);
      const inventoryTotal = sum(parts.slice(0, lines.length));
      const receivedValue = dec(received.value);
      const postingLines: PostingLine[] = [
        { account: { key: 'inventory' }, amount: receivedValue, description: 'Goods received' },
        { account: { key: 'inventory_in_transit' }, amount: inventoryTotal.minus(receivedValue), description: 'Goods not yet received' },
        ...lines.map((l, i) => ({
          account: (codes.find((c) => c.id === l.taxCodeId)?.inputAccountId ? { id: codes.find((c) => c.id === l.taxCodeId)!.inputAccountId! } : { key: 'input_vat' as const }),
          amount: parts[lines.length + i]!, taxCodeId: l.taxCodeId, description: 'Input VAT',
        })),
        { account: { key: 'accounts_payable' }, amount: neg(p.totalBase), partyType: 'supplier', partyId: p.supplierId, currency: p.currency, exchangeRate: p.exchangeRate, foreignAmount: p.currency !== this.scope.tenant.organization.baseCurrency ? neg(p.total) : undefined, description: p.supplierInvoiceNo ? `Supplier invoice ${p.supplierInvoiceNo}` : 'Supplier bill' },
      ];
      const entry = await new PostingService(tx, this.scope).post({ date: p.purchaseDate, entryType: 'system', description: `Purchase ${p.purchaseNo}`, source: { type: 'purchase', id, event: 'posted', ref: p.purchaseNo }, lines: postingLines });
      await this.repo(tx).update(id, { status: 'posted', postedAt: new Date(), postedBy: this.scope.tenant.userId, journalEntryId: entry?.id ?? null });
      await audit(tx, this.scope, { action: 'purchase.posted', entityType: 'purchase', entityId: id, summary: `Purchase ${p.purchaseNo} posted${received.receiptNo ? `, goods received (${received.receiptNo})` : ''}` });
    });
    return this.get(id);
  }

  /** Receive remaining goods of a posted purchase: Dr Inventory, Cr Goods not yet received. */
  async receive(id: string, input: { note?: string | null; lines: { purchaseLineId: string; quantity: string }[] }) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== 'posted') throw new BusinessRuleError('Post the purchase before receiving goods');
      const r = await this.receiveLines(tx, p, input.lines.map((x) => ({ lineId: x.purchaseLineId, quantity: x.quantity })), input.note);
      await new PostingService(tx, this.scope).post({
        date: new Intl.DateTimeFormat('en-CA', { timeZone: this.scope.tenant.organization.timezone }).format(new Date()),
        entryType: 'system', description: `Goods received ${r.receiptNo} for ${p.purchaseNo}`,
        source: { type: 'purchase_receipt', id: r.receiptId!, event: 'posted', ref: r.receiptNo },
        lines: [{ account: { key: 'inventory' }, amount: r.value }, { account: { key: 'inventory_in_transit' }, amount: neg(r.value) }],
      });
      await audit(tx, this.scope, { action: 'purchase.received', entityType: 'purchase', entityId: id, summary: `${r.receiptNo}: goods received for ${p.purchaseNo}` });
    });
    return this.get(id);
  }

  /** Return received goods to the supplier. Stock leaves at moving average; the difference to the bill price is a cost variance. */
  async return(id: string, input: { returnDate: string; reason: string; lines: { purchaseLineId: string; quantity: string }[] }) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== 'posted') throw new BusinessRuleError('Only posted purchases can be returned');
      const repo = this.repo(tx);
      const lines = await repo.lines(id);
      const items = input.lines.map((r) => {
        const l = lines.find((x) => x.id === r.purchaseLineId);
        if (!l) throw new NotFoundError('Purchase line');
        const returnable = sub(l.receivedQuantity, l.returnedQuantity);
        if (gt(r.quantity, returnable)) throw new BusinessRuleError(`Only ${returnable.toString()} of line ${l.lineNo} can be returned`);
        const ratio = dec(r.quantity).div(l.quantity);
        return { l, quantity: r.quantity, net: toMoney(round(mul(l.netAmount, ratio), 4)), tax: toMoney(round(mul(l.taxAmount, ratio), 4)) };
      });
      const returnNo = await nextDocumentNumber(tx, this.orgId, 'purchase_return');
      const netTotal = sum(items.map((i) => i.net));
      const taxTotal = sum(items.map((i) => i.tax));
      const total = toMoney(netTotal.plus(taxTotal));
      if (gt(total, sub(p.total, p.returnedTotal))) throw new BusinessRuleError('Return exceeds the unreturned purchase amount');
      const ret = await repo.insertReturn({ purchaseId: id, returnNo, returnDate: input.returnDate, reason: input.reason, subtotal: toMoney(netTotal), taxTotal: toMoney(taxTotal), total, costTotalBase: '0', createdBy: this.scope.tenant.userId });
      const moves = await applyStockMovements(
        tx,
        this.scope,
        items.map((i) => ({ productId: i.l.productId, locationId: p.locationId, type: 'purchase_return' as const, quantity: i.quantity, cost: { kind: 'issue' as const }, reason: `Return ${returnNo} to supplier: ${input.reason}`, referenceType: 'purchase_return', referenceId: ret.id, referenceNo: returnNo })),
      );
      const costBase = sum(moves.map((m) => dec(m.valueChange).neg().toString()));
      for (const [k, i] of items.entries()) {
        await repo.setLineReturned(i.l.id, toQuantity(dec(i.l.returnedQuantity).plus(i.quantity)));
        await repo.insertReturnLine({ returnId: ret.id, purchaseLineId: i.l.id, productId: i.l.productId, quantity: toQuantity(i.quantity), netAmount: i.net, taxAmount: i.tax, costBase: toMoney(dec(moves[k]!.valueChange).neg()) });
      }
      const rate = p.exchangeRate;
      const apBase = toMoney(round(mul(total, rate), 4));
      const taxBase = toMoney(round(mul(taxTotal, rate), 4));
      const variance = dec(apBase).minus(taxBase).minus(costBase);
      const entry = await new PostingService(tx, this.scope).post({
        date: input.returnDate, entryType: 'system', description: `Purchase return ${returnNo} (${p.purchaseNo})`,
        source: { type: 'purchase_return', id: ret.id, event: 'posted', ref: returnNo },
        lines: [
          { account: { key: 'accounts_payable' }, amount: apBase, partyType: 'supplier', partyId: p.supplierId, description: 'Debit note' },
          { account: { key: 'input_vat' }, amount: neg(taxBase), description: 'Input VAT reversed' },
          { account: { key: 'inventory' }, amount: neg(costBase), description: 'Goods returned (moving average)' },
          { account: { key: 'inventory_adjustment' }, amount: variance.neg(), description: 'Purchase price variance on return' },
        ],
      });
      const returnedTotal = toMoney(dec(p.returnedTotal).plus(total));
      const balanceDue = toMoney(sub(p.total, p.amountPaid).minus(returnedTotal).lt(0) ? 0 : sub(p.total, p.amountPaid).minus(returnedTotal));
      await repo.updateReturn(ret.id, { costTotalBase: toMoney(costBase), journalEntryId: entry?.id ?? null });
      await repo.update(id, { returnedTotal, balanceDue, paymentStatus: paymentStatus(toMoney(sub(p.total, returnedTotal)), p.amountPaid) });
      await audit(tx, this.scope, { action: 'purchase.returned', entityType: 'purchase', entityId: id, summary: `${returnNo}: returned goods worth ${total} ${p.currency} — ${input.reason}` });
    });
    return this.get(id);
  }

  async pay(id: string, input: { paymentDate: string; cashAccountId: string; amount: string; exchangeRate?: string; reference?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.lock(tx, id);
      if (p.status !== 'posted') throw new BusinessRuleError('Post the purchase before paying it');
      await recordBillPayment(tx, this.scope, { type: 'purchase', id, no: p.purchaseNo, supplierId: p.supplierId, currency: p.currency, exchangeRate: p.exchangeRate, balanceDue: p.balanceDue }, input);
      const amountPaid = toMoney(dec(p.amountPaid).plus(input.amount));
      const balanceDue = toMoney(dec(p.balanceDue).minus(input.amount));
      await this.repo(tx).update(id, { amountPaid, balanceDue, paymentStatus: paymentStatus(toMoney(sub(p.total, p.returnedTotal)), amountPaid) });
      await audit(tx, this.scope, { action: 'purchase.paid', entityType: 'purchase', entityId: id, summary: `Paid ${input.amount} ${p.currency} on ${p.purchaseNo}` });
    });
    return this.get(id);
  }

  list(q: PurchaseListQuery) {
    return this.repo().list(q);
  }

  get(id: string) {
    return this.repo().detail(id);
  }

  /** Purchase price history for a product (Finance costing). */
  priceHistory(productId: string) {
    return this.repo().priceHistory(productId);
  }
}
