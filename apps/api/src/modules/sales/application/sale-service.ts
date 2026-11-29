import type { DbExecutor } from '@bms/database';
import type { CompleteSaleInput } from '@bms/contracts';
import {
  BusinessRuleError, ConflictError, FeatureLockedError, ForbiddenError, NotFoundError,
  currencyDecimals, dec, div, gt, isZero, sub, sum, toBusinessDate, toMoney, toQuantity,
} from '@bms/shared';
import { audit } from '../../../shared/audit';
import { findPgError } from '../../../shared/errors';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { publish } from '../../../shared/events';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { applyStockMovements } from '../../inventory/application/stock-ledger';
import { findExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { applyTenders, calculateSale } from '../domain/sale-calculator';
import { apportionRefundLine } from '../domain/refund-apportionment';
import { getCashSessionLocator, getSaleTaxResolver } from './ports';
import { SaleRepository } from '../infrastructure/sale-repository';

export class SaleService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }

  /** Price a cart without saving (POS preview). */
  async quote(input: Omit<CompleteSaleInput, 'payments'> & { payments?: CompleteSaleInput['payments'] }) {
    return this.scope.db.transaction(async (tx) => {
      const priced = await this.price(tx, input);
      // Never persist a quote.
      return { ...priced.totals, currency: priced.currency, pricesIncludeTax: priced.pricesIncludeTax, lines: priced.totals.lines.map((l, i) => ({ ...l, name: priced.products[i]!.name, sku: priced.products[i]!.sku })) };
    });
  }

  private async price(tx: DbExecutor, input: Omit<CompleteSaleInput, 'payments'>) {
    const currency = this.t.organization.baseCurrency;
    const decimals = currencyDecimals(currency);
    const ids = [...new Set(input.lines.map((l) => l.productId))];
    const rows = await this.repo(tx).findProducts(ids);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const products = input.lines.map((l) => {
      const p = byId.get(l.productId);
      if (!p) throw new NotFoundError('Product');
      if (p.status !== 'active') throw new BusinessRuleError(`"${p.name}" is inactive and cannot be sold`);
      if (p.hasVariants) throw new BusinessRuleError(`Choose a variant of "${p.name}"`);
      return p;
    });
    const discounted = input.lines.some((l, i) => gt(l.discountAmount, 0) || (l.unitPrice !== undefined && !dec(l.unitPrice).eq(products[i]!.sellingPrice))) || gt(input.orderDiscount, 0);
    if (discounted && !can(this.t, 'sales.discount')) throw new ForbiddenError('Discounts and price changes require the "sales.discount" permission');

    let pricesIncludeTax = false;
    let taxes = new Map<string, { taxCodeId: string | null; rate: string }>();
    const resolver = getSaleTaxResolver();
    if (resolver && hasFeature(this.t, 'tax.engine')) {
      const r = await resolver.resolve(tx, this.scope, products.map((p) => ({ id: p.id, taxCodeId: p.taxCodeId })), toBusinessDate(new Date(), this.t.organization.timezone));
      pricesIncludeTax = r.pricesIncludeTax;
      taxes = r.byProduct;
    }
    const totals = calculateSale(
      input.lines.map((l, i) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: l.unitPrice ?? products[i]!.sellingPrice,
        lineDiscount: l.discountAmount,
        taxRate: taxes.get(l.productId)?.rate ?? '0',
      })),
      input.orderDiscount,
      { pricesIncludeTax, decimals },
    );
    return { totals, products, currency, decimals, pricesIncludeTax, taxes };
  }

  async complete(input: CompleteSaleInput, idempotencyKey?: string | null) {
    if (idempotencyKey) {
      const existing = await this.repo().findByIdempotencyKey(idempotencyKey);
      if (existing) return { ...(await this.get(existing.id)), replayed: true };
    }
    let saleId: string;
    try {
      saleId = await this.insertSale(input, idempotencyKey);
    } catch (err) {
      // Concurrent retry with the same key: PostgreSQL makes the loser wait for the winner and then
      // raises a unique violation. The sale exists, so answer with it instead of an error (F-09).
      const pg = findPgError(err);
      if (idempotencyKey && pg?.code === '23505' && (pg.constraint_name ?? pg.constraint) === 'sales_idempotency') {
        const winner = await this.repo().findByIdempotencyKey(idempotencyKey);
        if (winner) return { ...(await this.get(winner.id)), replayed: true };
      }
      throw err;
    }
    return { ...(await this.get(saleId)), replayed: false };
  }

  private insertSale(input: CompleteSaleInput, idempotencyKey?: string | null) {
    const orgId = this.t.organizationId;
    return this.scope.db.transaction(async (tx) => {
      const location = await resolveLocation(tx, orgId, input.locationId);
      const priced = await this.price(tx, input);
      const { totals, products, currency, decimals } = priced;
      const businessDate = toBusinessDate(new Date(), this.t.organization.timezone);

      // Payments: convert foreign-currency tenders at the provided or latest stored rate.
      const tenders: { method: string; amount: string; rate: string; currency: string; reference: string | null }[] = [];
      for (const p of input.payments) {
        const pc = p.currency ?? currency;
        const rate = pc === currency ? '1' : (p.exchangeRate ?? (await findExchangeRate(tx, orgId, pc, currency, businessDate)));
        tenders.push({ method: p.method, amount: p.amount, rate, currency: pc, reference: p.reference ?? null });
      }
      const applied = applyTenders(totals.total, tenders, decimals);
      if (gt(applied.balanceDue, 0)) {
        if (!hasFeature(this.t, 'finance.receivables')) throw new FeatureLockedError('Customers & receivables');
        if (!input.customerId) throw new BusinessRuleError('Select a customer for a credit sale');
      }
      let customerName = input.customerName ?? null;
      if (input.customerId) {
        if (!hasFeature(this.t, 'finance.receivables')) throw new FeatureLockedError('Customers & receivables');
        const cust = await this.repo(tx).findCustomer(input.customerId);
        if (!cust) throw new NotFoundError('Customer');
        customerName = cust.name;
      }

      const locator = getCashSessionLocator();
      const cashSessionId = locator && hasFeature(this.t, 'finance.cash_closing') ? await locator.openSessionFor(tx, this.scope) : null;
      const saleNo = await nextDocumentNumber(tx, orgId, 'sale');
      const repo = this.repo(tx);
      const sale = await repo.insert({
          locationId: location.id,
          saleNo,
          currency,
          subtotal: totals.subtotal,
          discountTotal: totals.discountTotal,
          taxTotal: totals.taxTotal,
          total: totals.total,
          amountPaid: applied.paid,
          changeDue: applied.change,
          balanceDue: applied.balanceDue,
          pricesIncludeTax: priced.pricesIncludeTax,
          customerId: input.customerId ?? null,
          customerName,
          note: input.note ?? null,
          cashierId: this.t.userId,
          cashSessionId,
          businessDate,
          idempotencyKey: idempotencyKey ?? null,
        });

      // Deduct stock in the same transaction — a failure anywhere rolls back the sale.
      const movements = await applyStockMovements(
        tx,
        this.scope,
        totals.lines.map((l) => ({
          productId: l.productId,
          locationId: location.id,
          type: 'sale' as const,
          quantity: l.quantity,
          cost: { kind: 'issue' as const },
          reason: `Sale ${saleNo}`,
          referenceType: 'sale',
          referenceId: sale.id,
          referenceNo: saleNo,
        })),
      );
      await repo.insertLines(
        sale.id,
        totals.lines.map((l, i) => ({
          lineNo: i + 1,
          productId: l.productId,
          productName: products[i]!.name,
          sku: products[i]!.sku,
          quantity: toQuantity(l.quantity),
          unitPrice: toMoney(l.unitPrice),
          discountAmount: l.discountAmount,
          taxCodeId: priced.taxes.get(l.productId)?.taxCodeId ?? null,
          taxRate: l.taxRate,
          taxAmount: l.taxAmount,
          netAmount: l.netAmount,
          lineTotal: l.lineTotal,
          costTotal: toMoney(dec(movements[i]!.valueChange).abs()),
        })),
      );
      await repo.insertPayments(
        sale.id,
        applied.tenders.map((p, i) => ({
          method: p.method as 'cash',
          currency: tenders[i]!.currency,
          amount: toMoney(p.amount),
          exchangeRate: p.rate,
          amountApplied: p.amountApplied,
          reference: tenders[i]!.reference,
        })),
      );
      await audit(tx, this.scope, { action: 'sale.completed', entityType: 'sale', entityId: sale.id, summary: `Sale ${saleNo} completed: ${totals.total} ${currency}` });
      await publish(tx, this.scope, 'sale.completed', { saleId: sale.id });
      return sale.id;
    });
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new SaleRepository(db, this.t.organizationId);
  }

  private lockSale(tx: DbExecutor, id: string) {
    return this.repo(tx).lock(id);
  }

  /** Void (cancel) a sale on its business day: full reversal of stock, never a delete. */
  async void(id: string, reason: string) {
    await this.scope.db.transaction(async (tx) => {
      const sale = await this.lockSale(tx, id);
      if (sale.status !== 'completed') throw new ConflictError('This sale has already been voided');
      if (gt(sale.refundedTotal, 0)) throw new BusinessRuleError('Sales with refunds cannot be voided; refund the remaining items instead');
      // Customer payments are separate documents with their own journal entries; a void would strand them (F-08).
      if (gt(sale.amountPaid, await this.repo(tx).paidAtSale(id))) {
        throw new BusinessRuleError('The customer has already paid part of this credit sale. Refund the items instead of voiding the sale.');
      }
      const today = toBusinessDate(new Date(), this.t.organization.timezone);
      if (sale.businessDate !== today) throw new BusinessRuleError('Only sales from today can be voided. Use a refund for earlier sales.');
      if (sale.cashierId !== this.t.userId && !can(this.t, 'sales.view_all')) throw new ForbiddenError("You cannot void another cashier's sale");
      const lines = await this.repo(tx).lines(id);
      await applyStockMovements(
        tx,
        this.scope,
        lines.map((l) => ({
          productId: l.productId,
          locationId: sale.locationId,
          type: 'sale_void' as const,
          quantity: l.quantity,
          cost: isZero(l.costTotal) ? { kind: 'average' as const } : { kind: 'cost' as const, unitCost: div(l.costTotal, l.quantity).toFixed(8) },
          reason: `Void of ${sale.saleNo}: ${reason}`,
          referenceType: 'sale',
          referenceId: sale.id,
          referenceNo: sale.saleNo,
        })),
      );
      await this.repo(tx).update(id, { status: 'voided', voidedAt: new Date(), voidedBy: this.t.userId, voidReason: reason });
      await audit(tx, this.scope, { action: 'sale.voided', entityType: 'sale', entityId: id, summary: `Sale ${sale.saleNo} voided: ${reason}` });
      await publish(tx, this.scope, 'sale.voided', { saleId: id });
    });
    return this.get(id);
  }

  /** Return items from a completed sale; optionally restock them at their original cost. */
  async refund(id: string, input: { reason: string; restock: boolean; method: string; lines: { saleLineId: string; quantity: string }[] }) {
    const refundId = await this.scope.db.transaction(async (tx) => {
      const sale = await this.lockSale(tx, id);
      if (sale.status !== 'completed') throw new BusinessRuleError('Voided sales cannot be refunded');
      if (input.method === 'credit') throw new BusinessRuleError('Choose how the refund is paid out');
      const decimals = currencyDecimals(sale.currency);
      const repo = this.repo(tx);
      const saleLines = await repo.lines(id);
      const byId = new Map(saleLines.map((l) => [l.id, l]));
      const prior = await repo.refundedPerLine(id);
      const seen = new Set<string>();
      const computed = input.lines.map((r) => {
        const l = byId.get(r.saleLineId);
        if (!l) throw new NotFoundError('Sale line');
        if (seen.has(l.id)) throw new BusinessRuleError(`"${l.productName}" appears more than once in this refund`);
        seen.add(l.id);
        const remaining = sub(l.quantity, l.refundedQuantity);
        if (gt(r.quantity, remaining)) throw new BusinessRuleError(`Only ${remaining.toString()} of "${l.productName}" can still be refunded`);
        const before = prior.get(l.id);
        // Rounding-safe share: net + tax = amount, and the last refund takes the exact remainder (F-01, F-07).
        const share = apportionRefundLine(l, { quantity: l.refundedQuantity, amount: before?.amount ?? '0', taxAmount: before?.taxAmount ?? '0' }, r.quantity, decimals);
        return { line: l, quantity: r.quantity, ...share };
      });
      const total = sum(computed.map((c) => c.amount));
      if (gt(total, sub(sale.total, sale.refundedTotal))) throw new BusinessRuleError('Refund exceeds the remaining sale amount');
      // A refund first settles what the customer still owes on the sale (credit note against the
      // receivable); only the remainder is paid out, and never more than was actually received (F-02).
      const receivableCredit = dec(sale.balanceDue).lt(total) ? dec(sale.balanceDue) : total;
      const payout = total.minus(receivableCredit);
      const alreadyPaidOut = await repo.refundPayouts(id);
      if (payout.gt(dec(sale.amountPaid).minus(alreadyPaidOut))) throw new BusinessRuleError('Refund exceeds the amount the customer has paid on this sale');
      const refundNo = await nextDocumentNumber(tx, this.t.organizationId, 'refund');
      const locator = getCashSessionLocator();
      const cashSessionId = locator && input.method === 'cash' && payout.gt(0) && hasFeature(this.t, 'finance.cash_closing') ? await locator.openSessionFor(tx, this.scope) : null;
      const refund = await repo.insertRefund(
        {
          saleId: id,
          refundNo,
          reason: input.reason,
          restock: input.restock,
          method: input.method,
          subtotal: toMoney(sum(computed.map((c) => c.net))),
          taxTotal: toMoney(sum(computed.map((c) => c.tax))),
          total: toMoney(total),
          receivableCredit: toMoney(receivableCredit),
          costTotal: toMoney(sum(computed.map((c) => c.cost))),
          cashSessionId,
          businessDate: toBusinessDate(new Date(), this.t.organization.timezone),
          createdBy: this.t.userId,
        },
        computed.map((c) => ({
          saleLineId: c.line.id,
          productId: c.line.productId,
          quantity: toQuantity(c.quantity),
          netAmount: toMoney(c.net),
          taxAmount: toMoney(c.tax),
          amount: toMoney(c.amount),
          costTotal: input.restock ? toMoney(c.cost) : '0',
        })),
      );
      for (const c of computed) {
        await repo.setLineRefunded(c.line.id, toQuantity(dec(c.line.refundedQuantity).plus(c.quantity)));
      }
      await repo.update(id, { refundedTotal: toMoney(dec(sale.refundedTotal).plus(total)), balanceDue: toMoney(dec(sale.balanceDue).minus(receivableCredit)) });
      if (input.restock) {
        await applyStockMovements(
          tx,
          this.scope,
          computed.map((c) => ({
            productId: c.line.productId,
            locationId: sale.locationId,
            type: 'sale_return' as const,
            quantity: c.quantity,
            cost: isZero(c.line.costTotal) ? { kind: 'average' as const } : { kind: 'cost' as const, unitCost: div(c.line.costTotal, c.line.quantity).toFixed(8) },
            reason: `Refund ${refundNo} of ${sale.saleNo}: ${input.reason}`,
            referenceType: 'refund',
            referenceId: refund.id,
            referenceNo: refundNo,
          })),
        );
      }
      const split = receivableCredit.gt(0) ? ` (${toMoney(receivableCredit)} credited to the customer's balance, ${toMoney(payout)} paid by ${input.method})` : '';
      await audit(tx, this.scope, { action: 'sale.refunded', entityType: 'sale', entityId: id, summary: `Refund ${refundNo} of ${total.toString()} on ${sale.saleNo}${split}${input.restock ? ' (restocked)' : ''}: ${input.reason}` });
      await publish(tx, this.scope, 'sale.refunded', { saleId: id, refundId: refund.id });
      return refund.id;
    });
    return (await this.repo().findRefund(refundId))!;
  }

  async get(id: string) {
    const row = await this.repo().detail(id);
    if (!row) throw new NotFoundError('Sale');
    if (row.sale.cashierId !== this.t.userId && !can(this.t, 'sales.view_all')) throw new NotFoundError('Sale');
    const { lines, payments, refunds } = row;
    const showCosts = hasFeature(this.t, 'finance.costing', 'read') && can(this.t, 'costing.view');
    return {
      ...row.sale,
      cashierName: row.cashierName,
      locationName: row.locationName,
      lines: lines.map((l) => (showCosts ? l : { ...l, costTotal: undefined })),
      payments,
      refunds,
    };
  }

  /** Data for a printable receipt. */
  async receipt(id: string) {
    const sale = await this.get(id);
    const { org, settings } = await this.repo().receiptSettings();
    return {
      business: { name: org.name, legalName: org.legalName, address: org.address, phone: org.phone, taxId: org.taxId },
      header: settings?.receiptHeader ?? null,
      footer: settings?.receiptFooter ?? 'Thank you for your purchase!',
      sale: { ...sale, lines: sale.lines.map(({ costTotal: _c, ...l }) => l) },
      timezone: this.t.organization.timezone,
    };
  }
}
