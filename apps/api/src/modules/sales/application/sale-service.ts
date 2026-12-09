import type { DbExecutor } from '@bms/database';
import type { CompleteSaleInput, OfflineSaleInfo } from '@bms/contracts';
import {
  applyTenders, calculateSale, discountCart, makeChange, type ActivePromotion,
  AppError, BusinessRuleError, ConflictError, FeatureLockedError, ForbiddenError, NotFoundError,
  currencyDecimals, dec, div, gt, isZero, maxRedeemablePoints, mul, pointsEarned, redemptionValue, round, roundCashUp, secondCurrencyFor, sub, sum, toBusinessDate, toMoney, toQuantity,
} from '@bms/shared';
import { audit } from '../../../shared/audit';
import { findPgError } from '../../../shared/errors';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { publish } from '../../../shared/events';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { applyStockMovements } from '../../inventory/application/stock-ledger';
import { OptionService, resolveLineOptions, type ChosenOption } from '../../products/application/option-service';
import { resolveIngredients } from '../../products/application/recipe-service';
import { ingredientShare } from '../domain/refund-apportionment';
import { convertWith, lookupExchangeRate, type FoundRate } from '../../currency/infrastructure/exchange-rates';
import { PromotionRepository } from '../infrastructure/promotion-repository';
import { apportionRefundLine } from '../domain/refund-apportionment';
import { getCashSessionLocator, getCustomerDirectory, getCustomerMessenger, getLoyaltyProgram, getSaleTaxResolver } from './ports';
import { receiptText } from '../domain/receipt-text';
import type { TelegramApi } from '../../../shared/telegram';
import { SaleRepository } from '../infrastructure/sale-repository';
import { OfflineSaleRepository, OfflineSnapshotRepository } from '../infrastructure/offline-sale-repository';
import { OpenOrderRepository, type OrderLineRow, type OrderRow } from '../infrastructure/open-order-repository';
import { assertOpen, billLabel, staleBill } from '../domain/open-order';
import { HardwareService } from './hardware-service';

const optionsOnFor = (t: ServiceScope['tenant']) => hasFeature(t, 'pos_advanced.options');

/** An amount converted to the other currency, to its minor unit, then up to a payable cash step. */
const inSecond = (amount: ReturnType<typeof dec>, currency: string) => roundCashUp(round(amount, currencyDecimals(currency)), currency);

/** Offline sales older than this are not recorded automatically (a manager deals with them). */
const OFFLINE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/** A device clock a little ahead of the server's is tolerated. */
const OFFLINE_CLOCK_SKEW_MS = 10 * 60 * 1000;
/** A void or refund done offline is refused when its time is in the future or more than 3 days ago, like a sale. */
function assertOfflineTime(at: Date, what: string) {
  if (at.getTime() > Date.now() + OFFLINE_CLOCK_SKEW_MS) throw new BusinessRuleError(`The ${what}'s time is in the future: check the device's clock`);
  if (Date.now() - at.getTime() > OFFLINE_MAX_AGE_MS) throw new BusinessRuleError(`The ${what} is more than 3 days old`);
}
/** The server has kept an offline sale it could not record; the till can let go of it. */
const refused = (issueId: string, reason: string) => new BusinessRuleError(`Offline sale kept for a manager to review: ${reason}`, { issueId, reason }, 'OFFLINE_SALE_REFUSED');

export class SaleService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }

  /** Price a cart without saving (POS preview). */
  async quote(input: Omit<CompleteSaleInput, 'payments'> & { payments?: CompleteSaleInput['payments'] }) {
    return this.scope.db.transaction(async (tx) => {
      const priced = await this.price(tx, (await this.withOpenOrder(tx, input, false)).input, { clampPoints: true });
      // Never persist a quote.
      return {
        ...priced.totals, currency: priced.currency, pricesIncludeTax: priced.pricesIncludeTax, orderDiscount: priced.orderDiscount, serviceCharge: priced.serviceCharge,
        ...this.secondView(priced.second, priced.totals.total),
        loyalty: priced.loyalty.rules && input.customerId
          ? {
              balance: priced.loyalty.balance, spendPerPoint: priced.loyalty.rules.spendPerPoint, pointValue: priced.loyalty.rules.pointValue, minRedeemPoints: priced.loyalty.rules.minRedeemPoints,
              maxRedeemPoints: priced.loyalty.maxRedeem, redeemPoints: priced.loyalty.redeem, redeemDiscount: priced.loyalty.discount, pointsToEarn: priced.loyalty.earn,
            }
          : null,
        lines: priced.totals.lines.map((l, i) => ({
          ...l, name: priced.products[i]!.name, sku: priced.products[i]!.sku, kind: priced.products[i]!.systemKey === 'service_charge' ? ('service_charge' as const) : ('item' as const),
          promotionId: priced.promos[i]!.promotionId, promotionName: priced.promos[i]!.promotionName, promotionDiscount: priced.promos[i]!.discount, promotionUnits: priced.promos[i]!.units,
          manualDiscount: priced.manual[i]!,
          ...priced.originals[i]!,
          optionsTotal: priced.options[i]!.total,
          options: priced.options[i]!.chosen.map((o) => ({ optionId: o.optionId, groupName: o.groupName, optionName: o.optionName, priceDelta: o.priceDelta })),
        })),
      };
    });
  }

  /**
   * The other cash currency and its rate today, both ways: `rate` = units of base per 1 unit (as on payments)
   * and `perBase` = units of it per 1 base unit. One of them is the saved rate, so conversions stay exact.
   */
  private async secondCurrency(tx: DbExecutor, date: string) {
    const base = this.t.organization.baseCurrency;
    const currency = secondCurrencyFor(base);
    if (!currency) return { currency: null, rate: null, perBase: null, rateDate: null };
    const found = await lookupExchangeRate(tx, this.t.organizationId, currency, base, date);
    const perBase = found ? (await lookupExchangeRate(tx, this.t.organizationId, base, currency, date))!.rate : null;
    return { currency, rate: found?.rate ?? null, perBase, rateDate: found?.rateDate ?? null };
  }

  /** The total in the other currency, rounded up to a payable cash amount (e.g. to 100 ៛). */
  private secondView(second: { currency: string | null; rate: string | null; perBase: string | null; rateDate: string | null }, total: string) {
    return {
      secondCurrency: second.currency,
      secondRate: second.rate,
      secondRateDate: second.rateDate,
      totalInSecond: second.currency && second.perBase ? inSecond(mul(total, second.perBase), second.currency) : null,
    };
  }

  /** Promotions on sale today, shaped for the pricing rules. `lock` serializes limited promotions across concurrent sales. */
  private async activePromotions(tx: DbExecutor, date: string, lock: boolean): Promise<ActivePromotion[]> {
    const repo = new PromotionRepository(tx, this.t.organizationId);
    const rows = await repo.activeOn(date, { lock });
    const targets = await repo.targets(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id, name: r.name, discountType: r.discountType, discountValue: r.discountValue, appliesTo: r.appliesTo,
      productIds: new Set(targets.filter((t) => t.promotionId === r.id && t.productId).map((t) => t.productId!)),
      categoryIds: new Set(targets.filter((t) => t.promotionId === r.id && t.categoryId).map((t) => t.categoryId!)),
      optionIds: new Set(targets.filter((t) => t.promotionId === r.id && t.optionId).map((t) => t.optionId!)),
      remainingUnits: r.maxTotalUnits === null ? null : sub(r.maxTotalUnits, r.unitsUsed).toString(),
      maxUnitsPerSale: r.maxUnitsPerSale,
    }));
  }

  private async price(tx: DbExecutor, input: Omit<CompleteSaleInput, 'payments'>, opts: {
      lockPromotions?: boolean; lockLoyalty?: boolean; clampPoints?: boolean;
      /** When the sale happened (offline sales arrive later): prices, promotions, rates and tax of that day. */
      at?: Date;
      /** An offline sale: the till's unit prices are kept without the discount permission, and flagged if different. */
      offline?: boolean;
      /** Brings an offline sale's total down to what the till charged (flagged), without the discount permission. */
      extraDiscount?: string;
    } = {},
  ) {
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
      if (p.systemKey) throw new BusinessRuleError(`"${p.name}" is added by the till, not sold as an item`);
      return p;
    });
    // Prices listed in another currency (B4: a $2.50 item in a riel shop) are converted at the day's rate,
    // using the saved rate in its own direction, and rounded to the sale currency's minor unit.
    const businessDate = toBusinessDate(opts.at ?? new Date(), this.t.organization.timezone);
    const rateFor = new Map<string, FoundRate>();
    for (const c of new Set(products.map((p) => p.currency).filter((c) => c !== currency))) {
      const found = await lookupExchangeRate(tx, this.t.organizationId, c, currency, businessDate);
      if (!found) throw new BusinessRuleError(`"${products.find((p) => p.currency === c)!.name}" is priced in ${c}. Set today's ${c} rate to sell it.`);
      rateFor.set(c, found);
    }
    // Item options (Advanced POS): the chosen options' price changes are part of the item's price, so
    // promotions and discounts apply to the whole item. Without the add-on, products sell at their own price.
    const optionsOn = hasFeature(this.t, 'pos_advanced.options');
    if (!optionsOn && input.lines.some((l) => l.options?.length || l.note)) throw new FeatureLockedError('Item options');
    const lineOptions: ChosenOption[][] = optionsOn
      ? await resolveLineOptions(tx, this.t.organizationId, input.lines.map((l, i) => ({ productId: l.productId, options: l.options ?? [], productName: products[i]!.name })))
      : input.lines.map(() => []);
    const optionTotals = lineOptions.map((os) => os.reduce((s, o) => s.plus(o.priceDelta), dec(0)));
    const listPrices = products.map((p, i) => {
      const own = p.currency === currency ? dec(p.sellingPrice) : round(convertWith(rateFor.get(p.currency)!, p.sellingPrice), decimals);
      const price = own.plus(optionTotals[i]!);
      if (price.lt(0)) throw new BusinessRuleError(`The options chosen make "${p.name}" cost less than zero`);
      return toMoney(price);
    });
    // Manual discounts (not automatic promotions) need the permission.
    const priceChanged = input.lines.some((l, i) => l.unitPrice !== undefined && !dec(l.unitPrice).eq(listPrices[i]!));
    const discounted =
      input.lines.some((l) => gt(l.discountAmount, 0) || gt(l.discountPercent ?? 0, 0)) || (priceChanged && !opts.offline) ||
      gt(input.orderDiscount, 0) || gt(input.orderDiscountPercent ?? 0, 0);
    if (discounted && !can(this.t, 'sales.discount')) throw new ForbiddenError('Discounts and price changes require the "sales.discount" permission');
    if (input.lines.some((l) => gt(l.discountAmount, 0) && l.discountPercent !== undefined) || (gt(input.orderDiscount, 0) && input.orderDiscountPercent !== undefined)) {
      throw new BusinessRuleError('Give a discount as an amount or a percentage, not both');
    }

    // Promotions first (best one per line, within its limits), then the manual line discount on what is left.
    const parentIds = [...new Set(products.filter((p) => p.parentId && !p.categoryId).map((p) => p.parentId!))];
    const parentCategory = new Map((parentIds.length ? await this.repo(tx).findProducts(parentIds) : []).map((p) => [p.id, p.categoryId]));
    const unitPrices = input.lines.map((l, i) => l.unitPrice ?? listPrices[i]!);
    // The original foreign price is kept on the line only when the listed price was used as is.
    const originals = input.lines.map((l, i) => (products[i]!.currency !== currency && (l.unitPrice === undefined || (opts.offline && dec(l.unitPrice).eq(listPrices[i]!))) ? { priceCurrency: products[i]!.currency, originalUnitPrice: products[i]!.sellingPrice } : { priceCurrency: null, originalUnitPrice: null }));
    const cart = discountCart(
      input.lines.map((l, i) => ({
        productId: l.productId, parentId: products[i]!.parentId, quantity: l.quantity, unitPrice: unitPrices[i]!, discountAmount: l.discountAmount, discountPercent: l.discountPercent,
        categoryId: products[i]!.categoryId ?? (products[i]!.parentId ? (parentCategory.get(products[i]!.parentId!) ?? null) : null),
        options: lineOptions[i]!.map((o) => ({ id: o.optionId, priceDelta: o.priceDelta })),
      })),
      await this.activePromotions(tx, businessDate, !!opts.lockPromotions),
      { orderDiscount: input.orderDiscount, orderDiscountPercent: input.orderDiscountPercent, decimals },
    );
    const { promos, manual, lineDiscounts, orderDiscount } = cart;

    // Loyalty (CRM): points used on this sale become an order discount worth points × point value. They are
    // the customer's own credit, so a cashier may use them without the discount permission.
    const amountLeft = dec(cart.amountLeft);
    const loyalty = await this.loyaltyFor(tx, input, amountLeft, decimals, { lock: !!opts.lockLoyalty, clamp: !!opts.clampPoints, offline: !!opts.offline });

    // Tax per line: the item's own code, or the code of a chosen option that sets one (e.g. "Take away").
    const lineTaxCodes = products.map((p, i) => {
      const set = [...new Set(lineOptions[i]!.map((o) => o.taxCodeId).filter((x): x is string => !!x))];
      if (set.length > 1) throw new BusinessRuleError(`The options chosen for "${p.name}" set different taxes`);
      return set[0] ?? p.taxCodeId;
    });
    let pricesIncludeTax = false;
    const lineTaxes: { taxCodeId: string | null; rate: string }[] = products.map(() => ({ taxCodeId: null, rate: '0' }));
    const resolver = getSaleTaxResolver();
    if (resolver && hasFeature(this.t, 'tax.engine')) {
      const r = await resolver.resolve(tx, this.scope, products.map((_, i) => ({ id: String(i), taxCodeId: lineTaxCodes[i]! })), businessDate);
      pricesIncludeTax = r.pricesIncludeTax;
      products.forEach((_, i) => (lineTaxes[i] = r.byProduct.get(String(i)) ?? lineTaxes[i]!));
    }
    let totals = calculateSale(
      input.lines.map((l, i) => ({
        productId: l.productId,
        quantity: l.quantity,
        unitPrice: unitPrices[i]!,
        lineDiscount: lineDiscounts[i]!,
        taxRate: lineTaxes[i]!.rate,
      })),
      dec(orderDiscount).plus(loyalty.discount).plus(opts.extraDiscount ?? 0).toFixed(4),
      { pricesIncludeTax, decimals },
    );
    // Service charge (tables): a percentage of what the items come to after every discount, as a line of its own
    // taxed at the business's standard rate, so receipts, refunds, reports and the ledger treat it as a sale.
    let serviceCharge: { percent: string; amount: string } | null = null;
    const sc = await this.serviceChargeRule(tx, input, !!opts.offline);
    if (sc) {
      const base = pricesIncludeTax ? dec(totals.total) : sum(totals.lines.map((l) => l.netAmount));
      const amount = round(mul(base, div(sc.percent, 100)), decimals);
      if (amount.gt(0)) {
        const product = await this.repo(tx).serviceChargeProduct();
        let tax = { taxCodeId: null as string | null, rate: '0' };
        if (resolver && hasFeature(this.t, 'tax.engine')) tax = (await resolver.resolve(tx, this.scope, [{ id: product.id, taxCodeId: product.taxCodeId }], businessDate)).byProduct.get(product.id) ?? tax;
        lineTaxes.push(tax);
        totals = calculateSale(
          [
            ...totals.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice, lineDiscount: l.discountAmount, taxRate: l.taxRate })),
            { productId: product.id, quantity: '1', unitPrice: toMoney(amount), lineDiscount: '0', taxRate: tax.rate },
          ],
          '0',
          { pricesIncludeTax, decimals },
        );
        products.push(product);
        promos.push({ promotionId: null, promotionName: null, units: '0', discount: '0' } as (typeof promos)[number]);
        manual.push('0');
        originals.push({ priceCurrency: null, originalUnitPrice: null });
        lineOptions.push([]);
        optionTotals.push(dec(0));
        serviceCharge = { percent: dec(sc.percent).toString(), amount: toMoney(amount) };
      }
    }
    const second = await this.secondCurrency(tx, businessDate);
    const earn = loyalty.rules && input.customerId ? pointsEarned(totals.total, loyalty.rules) : 0;
    const options = lineOptions.map((os, i) => ({ chosen: os, total: toMoney(optionTotals[i]!), note: input.lines[i]?.note ?? null }));
    return { totals, products, currency, decimals, pricesIncludeTax, lineTaxes, promos, manual, orderDiscount, second, originals, options, priceChanged, businessDate, serviceCharge, loyalty: { ...loyalty, earn } };
  }

  /**
   * Whether this sale carries the service charge, and at what percentage. By the business's rule it is on open
   * bills (or on every sale); taking it off where the rule puts it is a discount. Offline sales add it only
   * when the till says so.
   */
  private async serviceChargeRule(tx: DbExecutor, input: Omit<CompleteSaleInput, 'payments'>, offline: boolean) {
    if (!hasFeature(this.t, 'pos_advanced.tables')) {
      if (input.serviceCharge) throw new FeatureLockedError('Tables and open bills');
      return null;
    }
    const s = await this.repo(tx).saleSettings();
    if (!gt(s.serviceChargePercent, 0)) return null;
    const byRule = !offline && (s.serviceChargeScope === 'all' || !!input.openOrder);
    const wanted = input.serviceCharge ?? byRule;
    if (byRule && !wanted && !can(this.t, 'sales.discount')) throw new ForbiddenError('Taking off the service charge requires the "sales.discount" permission');
    return wanted ? { percent: s.serviceChargePercent } : null;
  }

  /**
   * The customer's points and how many of them this sale may use (and uses). A quote (`clamp`) uses as
   * many of the requested points as it can, so the till can ask for "all my points"; a sale must ask for
   * exactly what is allowed — the till sends what its fresh quote applied.
   */
  private async loyaltyFor(tx: DbExecutor, input: Omit<CompleteSaleInput, 'payments'>, amountLeft: ReturnType<typeof dec>, decimals: number, opts: { lock: boolean; clamp: boolean; offline?: boolean }) {
    const program = getLoyaltyProgram();
    const rules = input.customerId && program ? await program.rules(tx, this.scope) : null;
    const balance = rules && input.customerId ? await program!.balance(tx, this.scope, input.customerId, { lock: opts.lock }) : null;
    const maxRedeem = rules && balance !== null ? maxRedeemablePoints(balance, amountLeft, rules) : 0;
    const requested = input.redeemPoints ?? 0;
    // A quote uses as many as allowed; an offline sale uses what the customer still has (they may have used
    // points elsewhere since the till's copy was saved): the rest of that discount is covered and flagged.
    const redeem = opts.clamp || opts.offline ? (rules && Math.min(requested, maxRedeem) >= Math.max(1, rules.minRedeemPoints) ? Math.min(requested, maxRedeem) : 0) : requested;
    if (redeem > 0) {
      if (!input.customerId) throw new BusinessRuleError('Choose the customer whose points are used');
      if (!hasFeature(this.t, 'crm.loyalty')) throw new FeatureLockedError('Loyalty points');
      if (!rules) throw new BusinessRuleError('Loyalty points are switched off');
      if (balance === null) throw new NotFoundError('Customer');
      if (redeem < rules.minRedeemPoints) throw new BusinessRuleError(`At least ${rules.minRedeemPoints} points are needed to use points`);
      if (redeem > balance) throw new BusinessRuleError(`The customer has only ${balance} points`);
      if (redeem > maxRedeem) throw new BusinessRuleError(`At most ${maxRedeem} points can be used on this sale`);
    }
    const discount = redeem && rules ? toMoney(redemptionValue(redeem, rules, decimals)) : '0.0000';
    return { rules, balance, maxRedeem, redeem, discount, short: redeem < requested };
  }

  async complete(input: CompleteSaleInput, idempotencyKey?: string | null) {
    if (input.offline && input.openOrder) throw new BusinessRuleError('Open bills cannot be paid offline');
    if (input.offline) return this.completeOffline(input as CompleteSaleInput & { offline: OfflineSaleInfo }, idempotencyKey);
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

  /**
   * A sale the till made offline (Advanced POS), sent when the connection came back. Goods have already
   * left the shop, so what can be recorded is recorded — with anything unusual flagged for a manager — and
   * what cannot (closed period, too old, a product gone …) is kept as an issue instead of being lost. Either
   * way the till may forget it: it gets the sale, or an OFFLINE_SALE_REFUSED error naming the issue.
   */
  private async completeOffline(input: CompleteSaleInput & { offline: OfflineSaleInfo }, idempotencyKey?: string | null) {
    if (!idempotencyKey) throw new BusinessRuleError('An offline sale must be sent with its Idempotency-Key');
    const existing = await this.repo().findByIdempotencyKey(idempotencyKey);
    if (existing) return this.afterOffline(existing.id, input.offline, true);
    const offline = this.offlineRepo();
    const known = await offline.findIssueByKey(idempotencyKey);
    if (known) throw refused(known.id, known.reason);

    // Without the add-on (e.g. the trial ended while the till was offline) nobody could review an issue:
    // refuse outright so the till keeps the sale until the plan is renewed.
    if (!hasFeature(this.t, 'pos_advanced.offline')) throw new FeatureLockedError('Offline selling');
    const soldAt = new Date(input.offline.soldAt);
    const now = Date.now();
    let reason: string | null = null;
    if (soldAt.getTime() > now + OFFLINE_CLOCK_SKEW_MS) reason = "The sale's time is in the future: check the device's clock";
    else if (now - soldAt.getTime() > OFFLINE_MAX_AGE_MS) reason = 'The sale is more than 3 days old';
    if (!reason) {
      try {
        const saleId = await this.insertSale(input, idempotencyKey, soldAt);
        return this.afterOffline(saleId, input.offline, false);
      } catch (err) {
        const pg = findPgError(err);
        if (pg?.code === '23505' && (pg.constraint_name ?? pg.constraint) === 'sales_idempotency') {
          const winner = await this.repo().findByIdempotencyKey(idempotencyKey);
          if (winner) return this.afterOffline(winner.id, input.offline, true);
        }
        if (!(err instanceof AppError)) throw err;
        reason = err.message;
      }
    }
    const issue = await this.scope.db.transaction(async (tx) => {
      const row = await this.offlineRepo(tx).insertIssue({
        idempotencyKey,
        offlineRef: input.offline.ref,
        cashierId: this.t.userId,
        soldAt,
        chargedTotal: input.offline.chargedTotal,
        reason: reason!,
        payload: input,
      });
      if (row.created) {
        await this.offlineRepo(tx).notifyReview();
        await audit(tx, this.scope, { action: 'sale.offline_refused', entityType: 'offline_sale_issue', entityId: row.id, summary: `Offline sale ${input.offline.ref} could not be recorded: ${reason}` });
      }
      return row;
    });
    throw refused(issue.id, issue.reason);
  }

  /**
   * An offline sale the cashier voided on the device before it was sent is voided as of that moment. If it
   * cannot be (no void permission, a refund since …), the sale stays and is flagged for a manager.
   */
  private async afterOffline(saleId: string, info: OfflineSaleInfo, replayed: boolean) {
    if (info.voided) {
      let failed = !can(this.t, 'sales.void');
      if (!failed) {
        try {
          await this.void(saleId, info.voided.reason, { at: info.voided.at });
        } catch (err) {
          if (!(err instanceof AppError)) throw err;
          failed = true;
        }
      }
      if (failed) {
        await this.scope.db.transaction(async (tx) => {
          const sale = await this.lockSale(tx, saleId);
          const flags = sale.offlineFlags ?? [];
          if (!flags.includes('void_failed')) {
            await this.offlineRepo(tx).flag(saleId, [...flags, 'void_failed']);
            await this.offlineRepo(tx).notifyReview();
          }
        });
      }
    }
    return { ...(await this.get(saleId)), replayed };
  }

  private offlineRepo(db: DbExecutor = this.scope.db) {
    return new OfflineSaleRepository(db, this.t.organizationId);
  }

  /**
   * Everything the till needs to sell without the server, priced as today: products with their list price in
   * the sale currency and VAT rate, categories, promotions (with their end date), the second currency's rate
   * and saved customers. The till refreshes it every few minutes while online.
   */
  async offlineSnapshot() {
    const db = this.scope.db;
    const currency = this.t.organization.baseCurrency;
    const decimals = currencyDecimals(currency);
    const businessDate = toBusinessDate(new Date(), this.t.organization.timezone);
    const snap = new OfflineSnapshotRepository(db, this.t.organizationId);
    const [rows, categories] = await Promise.all([snap.products(), snap.categories()]);
    const rateFor = new Map<string, FoundRate | null>();
    for (const c of new Set(rows.map((p) => p.currency).filter((c) => c !== currency))) rateFor.set(c, await lookupExchangeRate(db, this.t.organizationId, c, currency, businessDate));
    let pricesIncludeTax = false;
    let taxes = new Map<string, { taxCodeId: string | null; rate: string }>();
    const resolver = getSaleTaxResolver();
    if (resolver && hasFeature(this.t, 'tax.engine') && rows.length) {
      const r = await resolver.resolve(db, this.scope, rows.map((p) => ({ id: p.id, taxCodeId: p.taxCodeId })), businessDate);
      pricesIncludeTax = r.pricesIncludeTax;
      taxes = r.byProduct;
    }
    // A product priced in a currency without today's rate cannot be sold (online either), so it is left out.
    const products = rows.flatMap((p) => {
      const rate = p.currency === currency ? null : rateFor.get(p.currency);
      if (p.currency !== currency && !rate) return [];
      const listPrice = rate ? toMoney(round(convertWith(rate, p.sellingPrice), decimals)) : p.sellingPrice;
      return [{ ...p, listPrice, taxRate: taxes.get(p.id)?.rate ?? '0', optionGroupIds: [] as string[] }];
    });
    // Item options (Advanced POS): active groups with their active options, and which products offer them.
    type TillGroup = Awaited<ReturnType<OptionService['forTill']>>['groups'][number];
    let optionGroups: (Omit<TillGroup, 'options'> & { options: (TillGroup['options'][number] & { taxRate: string | null })[] })[] = [];
    if (hasFeature(this.t, 'pos_advanced.options')) {
      const till = await new OptionService(this.scope).forTill(products.map((p) => p.id));
      for (const p of products) p.optionGroupIds = till.byProduct[p.id] ?? [];
      // An option that taxes the item with another code carries that code's rate today.
      const taxed = till.groups.flatMap((g) => g.options.filter((o) => o.taxCodeId).map((o) => ({ id: o.id, taxCodeId: o.taxCodeId })));
      const rates = resolver && hasFeature(this.t, 'tax.engine') && taxed.length ? (await resolver.resolve(db, this.scope, taxed, businessDate)).byProduct : new Map<string, { rate: string }>();
      optionGroups = till.groups.map((g) => ({ ...g, options: g.options.map((o) => ({ ...o, taxRate: o.taxCodeId ? (rates.get(o.id)?.rate ?? '0') : null })) }));
    }
    const promoRepo = new PromotionRepository(db, this.t.organizationId);
    const promoRows = await promoRepo.activeOn(businessDate);
    const targets = await promoRepo.targets(promoRows.map((r) => r.id));
    const promotions = promoRows.map((r) => ({
      id: r.id, name: r.name, discountType: r.discountType, discountValue: r.discountValue, appliesTo: r.appliesTo, endsOn: r.endsOn,
      productIds: targets.filter((t) => t.promotionId === r.id && t.productId).map((t) => t.productId!),
      categoryIds: targets.filter((t) => t.promotionId === r.id && t.categoryId).map((t) => t.categoryId!),
      optionIds: targets.filter((t) => t.promotionId === r.id && t.optionId).map((t) => t.optionId!),
      remainingUnits: r.maxTotalUnits === null ? null : sub(r.maxTotalUnits, r.unitsUsed).toString(),
      maxUnitsPerSale: r.maxUnitsPerSale,
    }));
    const second = await this.secondCurrency(db, businessDate);
    const customers = hasFeature(this.t, 'crm.customers') && can(this.t, 'customers.view') ? await snap.customers() : [];
    // Points can be used offline from the saved balances, priced with these rules.
    const program = getLoyaltyProgram();
    const loyalty = customers.length && program && hasFeature(this.t, 'crm.loyalty') ? await program.rules(db, this.scope) : null;
    return {
      generatedAt: new Date().toISOString(), businessDate, currency, timezone: this.t.organization.timezone, pricesIncludeTax,
      products, categories, promotions, customers, optionGroups, loyalty,
      second: { currency: second.currency, rate: second.rate, perBase: second.perBase, rateDate: second.rateDate },
    };
  }

  /** Offline sales a manager should look at: synced with flags, and refused ones kept as issues. */
  async offlineReview() {
    const repo = this.offlineRepo();
    const [flagged, issues] = await Promise.all([repo.flagged(), repo.openIssues()]);
    // Name the products of refused sales, so a manager can re-enter them by hand.
    const linesOf = (payload: Record<string, unknown>) => (payload.lines ?? []) as { productId: string; quantity: string; unitPrice?: string }[];
    const ids = [...new Set(issues.flatMap((i) => linesOf(i.payload).map((l) => l.productId)))];
    const names = new Map((ids.length ? await this.repo().findProducts(ids) : []).map((p) => [p.id, p.name]));
    return {
      flagged,
      issues: issues.map(({ payload, ...i }) => ({
        ...i,
        lines: linesOf(payload).map((l) => ({ productId: l.productId, name: names.get(l.productId) ?? 'Unknown product', quantity: l.quantity, unitPrice: l.unitPrice ?? null })),
        payments: ((payload.payments ?? []) as { method: string; amount: string; currency?: string }[]).map((p) => ({ method: p.method, amount: p.amount, currency: p.currency ?? null })),
        customerName: (payload.customerName as string | undefined) ?? null,
      })),
    };
  }

  async markOfflineReviewed(id: string, note: string | null) {
    return this.scope.db.transaction(async (tx) => {
      const r = await this.offlineRepo(tx).markReviewed(id, this.t.userId, note);
      if (!r) throw new NotFoundError('Offline sale to review');
      await audit(tx, this.scope, { action: 'sale.offline_reviewed', entityType: 'sale', entityId: id, summary: `Offline sale ${r.saleNo} reviewed${note ? `: ${note}` : ''}` });
      return r;
    });
  }

  async resolveOfflineIssue(id: string, note: string) {
    return this.scope.db.transaction(async (tx) => {
      const r = await this.offlineRepo(tx).resolveIssue(id, this.t.userId, note);
      if (!r) throw new NotFoundError('Offline sale issue');
      await audit(tx, this.scope, { action: 'sale.offline_issue_resolved', entityType: 'offline_sale_issue', entityId: id, summary: `Offline sale ${r.offlineRef} dealt with: ${note}` });
      return r;
    });
  }

  /**
   * Paying an open bill (Advanced POS): the sale's items are the bill's, as saved at the version the till
   * shows, all of them or the ones chosen ("2 of the 3 lattes"). A manual amount discount on a line is shared
   * out by quantity. `lock` (when paying) holds the bill until the sale is saved, so it is never paid twice.
   */
  private async withOpenOrder<T extends Omit<CompleteSaleInput, 'payments'>>(tx: DbExecutor, input: T, lock: boolean) {
    if (!input.openOrder) {
      if (!input.lines.length) throw new BusinessRuleError('Add at least one item');
      return { input, bill: null };
    }
    if (input.lines.length) throw new BusinessRuleError("An open bill's items come from the bill: send them through openOrder only");
    const repo = new OpenOrderRepository(tx, this.t.organizationId);
    const order = await repo.findOrder(input.openOrder.id, { lock });
    if (!order) throw new NotFoundError('Bill');
    assertOpen(order);
    if (order.version !== input.openOrder.version) throw staleBill();
    const lines = await repo.lines(order.id);
    if (!lines.length) throw new BusinessRuleError('This bill has no items');
    const byId = new Map(lines.map((l) => [l.id, l]));
    const wanted = input.openOrder.lines ?? lines.map((l) => ({ lineId: l.id, quantity: l.quantity }));
    if (new Set(wanted.map((w) => w.lineId)).size !== wanted.length) throw new BusinessRuleError('An item is chosen twice');
    const take = wanted
      .map((w) => {
        const line = byId.get(w.lineId);
        if (!line) throw staleBill();
        if (dec(w.quantity).gt(line.quantity)) throw new BusinessRuleError('More is chosen than the bill has of an item');
        const quantity = toQuantity(w.quantity);
        const discountAmount = line.discountPercent !== null ? '0' : toMoney(dec(line.discountAmount).times(quantity).div(line.quantity));
        return { line, quantity, discountAmount };
      })
      .sort((a, b) => a.line.sortOrder - b.line.sortOrder);
    // After the add-on lapses, items sell at their own price (as anywhere else), so the bill can still be paid.
    const optionsOn = hasFeature(this.t, 'pos_advanced.options');
    const saleLines = take.map(({ line, quantity, discountAmount }) => ({
      productId: line.productId, quantity, discountAmount, options: optionsOn ? line.optionIds : [],
      ...(line.discountPercent !== null ? { discountPercent: dec(line.discountPercent).toString() } : {}),
      note: optionsOn ? line.note : null,
    }));
    return { input: { ...input, lines: saleLines }, bill: { order, lines, take } };
  }

  /** After a sale paid (part of) a bill: what was paid comes off the bill; a bill with nothing left is paid. */
  private async settleBill(tx: DbExecutor, bill: { order: OrderRow; lines: OrderLineRow[]; take: { line: OrderLineRow; quantity: string; discountAmount: string }[] }) {
    const repo = new OpenOrderRepository(tx, this.t.organizationId);
    const gone: string[] = [];
    for (const { line, quantity, discountAmount } of bill.take) {
      const left = dec(line.quantity).minus(quantity);
      if (left.lte(0)) gone.push(line.id);
      else await repo.updateLine(line.id, { quantity: toQuantity(left), discountAmount: toMoney(dec(line.discountAmount).minus(discountAmount)) });
    }
    await repo.deleteLines(gone);
    const rest = await repo.lines(bill.order.id);
    if (!rest.length) {
      await repo.updateOrder(bill.order.id, this.t.userId, { status: 'paid', closedAt: new Date(), total: '0', itemCount: '0' });
      return;
    }
    // What the rest comes to now (for the bill's tile); if it cannot be priced, it is priced when paid.
    let total: string | null = null;
    try {
      total = (await this.price(tx, { lines: rest.map((l) => ({ productId: l.productId, quantity: l.quantity, discountAmount: l.discountPercent !== null ? '0' : l.discountAmount, ...(l.discountPercent !== null ? { discountPercent: dec(l.discountPercent).toString() } : {}), options: optionsOnFor(this.t) ? l.optionIds : [], note: optionsOnFor(this.t) ? l.note : null })), orderDiscount: '0', redeemPoints: 0, tip: '0', note: null, customerName: null })).totals.total;
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
    }
    await repo.updateOrder(bill.order.id, this.t.userId, { ...(total !== null ? { total } : {}), itemCount: toQuantity(rest.reduce((s, l) => s.plus(l.quantity), dec(0))) });
  }

  private insertSale(saleInput: CompleteSaleInput, idempotencyKey?: string | null, soldAt?: Date) {
    const orgId = this.t.organizationId;
    const offline = saleInput.offline;
    return this.scope.db.transaction(async (tx) => {
      const opened = await this.withOpenOrder(tx, saleInput, true);
      const bill = opened.bill;
      let input = opened.input;
      // A customer added on the till while offline arrives with the sale (or is matched by phone).
      if (input.newCustomer) {
        if (!offline) throw new BusinessRuleError('Add the customer first: new customers come with offline sales only');
        if (!hasFeature(this.t, 'crm.customers')) throw new FeatureLockedError('Customer profiles');
        if (!can(this.t, 'customers.create') && !can(this.t, 'customers.manage')) throw new ForbiddenError('Adding customers requires the "customers.create" permission');
        const c = await getCustomerDirectory()!.ensure(tx, this.scope, { id: input.newCustomer.id, name: input.newCustomer.name, phone: input.newCustomer.phone ?? null });
        input = { ...input, customerId: c.id };
      }
      const location = await resolveLocation(tx, orgId, bill ? bill.order.locationId : input.locationId);
      let priced = await this.price(tx, input, { lockPromotions: true, lockLoyalty: true, at: soldAt, offline: !!offline });
      // Offline: the customer paid what the till showed. If the server's total is higher (a promotion ran
      // out or changed while the till was offline), the difference becomes a discount; either way it is flagged.
      const flags: string[] = [];
      if (offline) {
        if (priced.priceChanged) flags.push('price_changed');
        if (priced.loyalty.short) flags.push('points_short');
        if (!dec(priced.totals.total).eq(offline.chargedTotal)) {
          flags.push('total_differs');
          const over = sub(priced.totals.total, offline.chargedTotal);
          if (over.gt(0)) priced = await this.price(tx, input, { lockPromotions: true, lockLoyalty: true, at: soldAt, offline: true, extraDiscount: over.toFixed(4) });
        }
      }
      const { totals, products, currency, decimals } = priced;
      const businessDate = priced.businessDate;

      // Payments: convert foreign-currency tenders at the day's saved rate. Only someone allowed to give
      // discounts may use another rate (a better rate is a discount); cashiers cannot.
      const tenders: { method: string; amount: string; rate: string; currency: string; reference: string | null }[] = [];
      let secondRate = priced.second.rate;
      let secondPerBase = priced.second.perBase;
      for (const p of input.payments) {
        const pc = p.currency ?? currency;
        let rate = '1';
        if (pc !== currency) {
          const saved = pc === priced.second.currency ? priced.second.rate : ((await lookupExchangeRate(tx, orgId, pc, currency, businessDate))?.rate ?? null);
          if (p.exchangeRate && !(saved && dec(saved).eq(p.exchangeRate)) && !can(this.t, 'sales.discount')) {
            throw new ForbiddenError(saved ? 'Only a manager can use a different exchange rate at the till' : `No ${pc} rate is set for today. Ask a manager to set it.`);
          }
          rate = p.exchangeRate ?? saved ?? '';
          if (!rate) throw new BusinessRuleError(`No ${pc} rate is set for today. Ask a manager to set it before taking ${pc}.`);
          if (pc === priced.second.currency && rate !== saved) {
            secondRate = rate;
            secondPerBase = null; // an override: convert with the rate given
          }
        }
        tenders.push({ method: p.method, amount: p.amount, rate, currency: pc, reference: p.reference ?? null });
      }
      // Tips (tables): on top of the total, owed to staff. The payments cover both; a sale paid later takes no tip.
      const tip = toMoney(input.tip ?? '0');
      if (gt(tip, 0)) {
        if (!hasFeature(this.t, 'pos_advanced.tables')) throw new FeatureLockedError('Tables and open bills');
        if (!(await this.repo(tx).saleSettings()).tipsEnabled) throw new BusinessRuleError('Tips are switched off. A manager can switch them on in Settings.');
      }
      const applied = applyTenders(dec(totals.total).plus(tip).toFixed(4), tenders, decimals);
      if (gt(tip, 0) && gt(applied.balanceDue, 0)) throw new BusinessRuleError('A tip cannot be added to a sale paid later');
      // Change: in riel by default where the business handles riel (decision 5), rounded to cash steps.
      const second = { currency: priced.second.currency, rate: secondRate, perBase: secondPerBase };
      const defaultChange = currency === 'KHR' || (second.currency === 'KHR' && second.rate) ? 'KHR' : currency;
      const change = makeChange(applied.change, { base: currency, second: second.currency, secondRate: second.rate, secondPerBase: second.perBase, changeIn: input.changeIn ?? defaultChange });
      if (gt(applied.balanceDue, 0)) {
        if (!hasFeature(this.t, 'finance.receivables')) throw new FeatureLockedError('Customers & receivables');
        if (!input.customerId) throw new BusinessRuleError('Select a customer for a credit sale');
      }
      let customerName = input.customerName ?? null;
      if (input.customerId) {
        if (!hasFeature(this.t, 'crm.customers')) throw new FeatureLockedError('Customer profiles');
        const cust = await this.repo(tx).findCustomer(input.customerId);
        if (!cust) throw new NotFoundError('Customer');
        customerName = cust.name;
      }

      const locator = getCashSessionLocator();
      let cashSessionId: string | null = null;
      if (locator && hasFeature(this.t, 'finance.cash_closing')) {
        // Offline: the register that was open when it was sold, unless it has been closed since (then the
        // sale stays out of that count and is flagged); otherwise the register open now, as online.
        const then = offline && soldAt ? await locator.sessionAt(tx, this.scope, soldAt) : null;
        if (then && !then.open) flags.push('register_closed');
        cashSessionId = then ? (then.open ? then.id : null) : await locator.openSessionFor(tx, this.scope);
      }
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
          amountPaid: toMoney(sub(applied.paid, tip)),
          tipAmount: tip,
          changeDue: applied.change,
          secondCurrency: second.rate ? second.currency : null,
          secondRate: second.rate,
          changeRounding: change.rounding,
          balanceDue: applied.balanceDue,
          pricesIncludeTax: priced.pricesIncludeTax,
          customerId: input.customerId ?? null,
          customerName,
          loyaltyPointsEarned: priced.loyalty.earn,
          loyaltyPointsRedeemed: priced.loyalty.redeem,
          loyaltyDiscount: priced.loyalty.discount,
          note: input.note ?? null,
          cashierId: this.t.userId,
          cashSessionId,
          businessDate,
          idempotencyKey: idempotencyKey ?? null,
          openOrderId: bill?.order.id ?? null,
          ...(offline && soldAt
            ? { soldOffline: true, offlineRef: offline.ref, completedAt: soldAt, syncedAt: new Date(), offlineChargedTotal: offline.chargedTotal }
            : {}),
        });

      // Deduct stock in the same transaction — a failure anywhere rolls back the sale. Recipes (Pro): items made
      // to order also use up their ingredients (and whatever their options add) from this store.
      const used = await resolveIngredients(tx, orgId, totals.lines.map((l, i) => ({ productId: l.productId, quantity: toQuantity(l.quantity), optionIds: priced.options[i]!.chosen.map((o) => o.optionId) })));
      const usedFlat = used.flatMap((list, i) => list.map((u) => ({ ...u, line: i })));
      const movements = await applyStockMovements(
        tx,
        this.scope,
        [...totals.lines.map((l) => ({
          productId: l.productId,
          locationId: location.id,
          type: 'sale' as const,
          quantity: l.quantity,
          cost: { kind: 'issue' as const },
          reason: `Sale ${saleNo}`,
          referenceType: 'sale',
          referenceId: sale.id,
          referenceNo: saleNo,
          // Offline: the goods are gone already; record the sale even if stock runs below zero (flagged).
          ...(offline ? { bypassNegativeCheck: true, occurredAt: soldAt } : {}),
        })),
        ...usedFlat.map((u) => ({
          productId: u.ingredientId,
          locationId: location.id,
          type: 'sale' as const,
          quantity: u.quantity,
          cost: { kind: 'issue' as const },
          reason: `Sale ${saleNo}: ${products[u.line]!.name}`,
          referenceType: 'sale',
          referenceId: sale.id,
          referenceNo: saleNo,
          ...(offline ? { bypassNegativeCheck: true, occurredAt: soldAt } : {}),
        }))],
      );
      const ingredientCosts = movements.slice(totals.lines.length).map((m) => toMoney(dec(m.valueChange).abs()));
      const lineCosts = totals.lines.map((_, i) => dec(toMoney(dec(movements[i]!.valueChange).abs())));
      usedFlat.forEach((u, k) => (lineCosts[u.line] = lineCosts[u.line]!.plus(ingredientCosts[k]!)));
      if (offline && movements.some((m) => m.tracked && dec(m.quantityAfter).lt(0)) && !(await this.offlineRepo(tx).allowsNegativeStock())) flags.push('stock_below_zero');
      const lineIds = await repo.insertLines(
        sale.id,
        totals.lines.map((l, i) => ({
          lineNo: i + 1,
          kind: products[i]!.systemKey === 'service_charge' ? ('service_charge' as const) : ('item' as const),
          productId: l.productId,
          productName: products[i]!.name,
          sku: products[i]!.sku,
          quantity: toQuantity(l.quantity),
          unitPrice: toMoney(l.unitPrice),
          discountAmount: l.discountAmount,
          taxCodeId: priced.lineTaxes[i]?.taxCodeId ?? null,
          taxRate: l.taxRate,
          taxAmount: l.taxAmount,
          netAmount: l.netAmount,
          lineTotal: l.lineTotal,
          costTotal: toMoney(lineCosts[i]!),
          promotionId: priced.promos[i]!.promotionId,
          promotionDiscount: priced.promos[i]!.discount,
          promotionQuantity: toQuantity(priced.promos[i]!.units),
          ...priced.originals[i]!,
          optionsTotal: priced.options[i]!.total,
          note: priced.options[i]!.note,
        })),
      );
      await repo.insertLineIngredients(usedFlat.map((u, k) => ({ saleLineId: lineIds[u.line]!, productId: u.ingredientId, quantity: u.quantity, costTotal: ingredientCosts[k]! })));
      await repo.insertLineOptions(
        priced.options.flatMap((o, i) => o.chosen.map((c) => ({ saleLineId: lineIds[i]!, optionId: c.optionId, groupName: c.groupName, optionName: c.optionName, priceDelta: c.priceDelta, sortOrder: c.sortOrder }))),
      );
      // Count promotion units (rows were locked while pricing; the database also refuses to exceed a limit).
      const promoUnits = new Map<string, string>();
      for (const p of priced.promos) if (p.promotionId) promoUnits.set(p.promotionId, dec(promoUnits.get(p.promotionId) ?? 0).plus(p.units).toString());
      for (const [id, units] of promoUnits) await new PromotionRepository(tx, orgId).addUnitsUsed(id, units);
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
      await repo.insertChange(sale.id, change.lines.map((l) => ({ currency: l.currency, amount: l.amount, exchangeRate: l.rate, amountBase: l.amountBase })));
      // Kitchen tickets (Advanced POS hardware): a bill sends anything not yet sent, then what is paid is done;
      // a counter sale sends its items. Offline sales print nothing (they reach the server later).
      const kitchen = new HardwareService(this.scope);
      if (bill) {
        const item = (l: OrderLineRow, quantity = l.quantity) => ({ productId: l.productId, optionIds: l.optionIds, note: l.note, quantity });
        await kitchen.syncBill(tx, { locationId: location.id, openOrderId: bill.order.id, saleId: sale.id, label: billLabel(bill.order) }, bill.lines.map((l) => item(l)), { paid: bill.take.map((t) => item(t.line, t.quantity)) });
        await this.settleBill(tx, bill);
      } else if (!offline) {
        await kitchen.sendSale(tx, { locationId: location.id, openOrderId: null, saleId: sale.id, label: input.customerName ? `${saleNo} · ${input.customerName}` : saleNo },
          input.lines.map((l) => ({ productId: l.productId, optionIds: optionsOnFor(this.t) ? (l.options ?? []) : [], note: optionsOnFor(this.t) ? (l.note ?? null) : null, quantity: toQuantity(l.quantity) })));
      }
      if (flags.length) {
        await this.offlineRepo(tx).flag(sale.id, flags);
        await this.offlineRepo(tx).notifyReview();
      }
      await audit(tx, this.scope, {
        action: 'sale.completed', entityType: 'sale', entityId: sale.id,
        summary: `Sale ${saleNo} completed: ${totals.total} ${currency}${bill ? ` for ${billLabel(bill.order)}` : ''}${offline ? ` (offline ${offline.ref}${flags.length ? `; to review: ${flags.join(', ')}` : ''})` : ''}`,
      });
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
  /** `at`: voided on a till while offline, sent later (same rules, as of that moment; sending it again is harmless). */
  async void(id: string, reason: string, opts: { at?: string } = {}) {
    const at = opts.at ? new Date(opts.at) : null;
    if (at) assertOfflineTime(at, 'void');
    await this.scope.db.transaction(async (tx) => {
      const sale = await this.lockSale(tx, id);
      if (at && sale.status === 'voided') return;
      if (sale.status !== 'completed') throw new ConflictError('This sale has already been voided');
      if (gt(sale.refundedTotal, 0)) throw new BusinessRuleError('Sales with refunds cannot be voided; refund the remaining items instead');
      // Customer payments are separate documents with their own journal entries; a void would strand them (F-08).
      if (gt(sale.amountPaid, await this.repo(tx).paidAtSale(id))) {
        throw new BusinessRuleError('The customer has already paid part of this credit sale. Refund the items instead of voiding the sale.');
      }
      const today = toBusinessDate(at ?? new Date(), this.t.organization.timezone);
      if (sale.businessDate !== today) throw new BusinessRuleError('Only sales from today can be voided. Use a refund for earlier sales.');
      if (sale.cashierId !== this.t.userId && !can(this.t, 'sales.view_all')) throw new ForbiddenError("You cannot void another cashier's sale");
      const lines = await this.repo(tx).lines(id);
      // A voided sale never happened: its promotion units become available again.
      for (const l of lines) if (l.promotionId && gt(l.promotionQuantity, 0)) await new PromotionRepository(tx, this.t.organizationId).addUnitsUsed(l.promotionId, dec(l.promotionQuantity).neg().toString());
      // Ingredients the items used (recipes) go back at the cost they left at.
      const used = await this.repo(tx).lineIngredients(lines.map((l) => l.id));
      const ownCost = (l: (typeof lines)[number]) => toMoney(used.filter((u) => u.saleLineId === l.id).reduce((s, u) => s.minus(u.costTotal), dec(l.costTotal)));
      const back = (cost: string, quantity: string) => (isZero(cost) ? { kind: 'average' as const } : { kind: 'cost' as const, unitCost: div(cost, quantity).toFixed(8) });
      await applyStockMovements(
        tx,
        this.scope,
        [...lines.map((l) => ({
          productId: l.productId,
          locationId: sale.locationId,
          type: 'sale_void' as const,
          quantity: l.quantity,
          cost: back(ownCost(l), l.quantity),
          reason: `Void of ${sale.saleNo}: ${reason}`,
          referenceType: 'sale',
          referenceId: sale.id,
          referenceNo: sale.saleNo,
        })),
        ...used.map((u) => ({
          productId: u.productId,
          locationId: sale.locationId,
          type: 'sale_void' as const,
          quantity: u.quantity,
          cost: back(u.costTotal, u.quantity),
          reason: `Void of ${sale.saleNo}: ${reason}`,
          referenceType: 'sale',
          referenceId: sale.id,
          referenceNo: sale.saleNo,
        }))],
      );
      await this.repo(tx).update(id, { status: 'voided', voidedAt: at ?? new Date(), voidedBy: this.t.userId, voidReason: reason });
      await audit(tx, this.scope, { action: 'sale.voided', entityType: 'sale', entityId: id, summary: `Sale ${sale.saleNo} voided: ${reason}` });
      await publish(tx, this.scope, 'sale.voided', { saleId: id });
    });
    return this.get(id);
  }

  /** Return items from a completed sale; optionally restock them at their original cost. */
  async refund(id: string, input: { reason: string; restock: boolean; method: string; lines: { saleLineId: string; quantity: string }[]; offline?: { at: string } }, idempotencyKey?: string | null) {
    // The same key again (a lost answer, or a refund made offline sent twice) is the same refund.
    if (idempotencyKey) {
      const known = await this.repo().findRefundByKey(idempotencyKey);
      if (known) return known;
    }
    const at = input.offline ? new Date(input.offline.at) : null;
    if (at) assertOfflineTime(at, 'refund');
    let refundId: string;
    try {
      refundId = await this.insertRefund(id, input, at, idempotencyKey ?? null);
    } catch (err) {
      const pg = findPgError(err);
      if (idempotencyKey && pg?.code === '23505' && (pg.constraint_name ?? pg.constraint) === 'sale_refunds_idempotency') {
        const winner = await this.repo().findRefundByKey(idempotencyKey);
        if (winner) return winner;
      }
      throw err;
    }
    return (await this.repo().findRefund(refundId))!;
  }

  private insertRefund(id: string, input: { reason: string; restock: boolean; method: string; lines: { saleLineId: string; quantity: string }[] }, at: Date | null, idempotencyKey: string | null) {
    return this.scope.db.transaction(async (tx) => {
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
      // Cash paid out goes to the register open now; one done offline, to the register open then (if still open).
      let cashSessionId: string | null = null;
      if (locator && input.method === 'cash' && payout.gt(0) && hasFeature(this.t, 'finance.cash_closing')) {
        const then = at ? await locator.sessionAt(tx, this.scope, at) : null;
        cashSessionId = at ? (then?.open ? then.id : null) : await locator.openSessionFor(tx, this.scope);
      }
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
          businessDate: toBusinessDate(at ?? new Date(), this.t.organization.timezone),
          idempotencyKey,
          refundedOfflineAt: at,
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
        // Restocking an item made from a recipe returns its share of the ingredients it used.
        const used = await repo.lineIngredients(computed.map((c) => c.line.id));
        const back = (cost: string, quantity: string) => (isZero(cost) ? { kind: 'average' as const } : { kind: 'cost' as const, unitCost: div(cost, quantity).toFixed(8) });
        const returned = computed.flatMap((c) =>
          used.filter((u) => u.saleLineId === c.line.id).map((u) => ({ u, quantity: ingredientShare(u.quantity, c.line.quantity, c.line.refundedQuantity, c.quantity) })),
        ).filter((r) => gt(r.quantity, 0));
        const ownCost = (c: (typeof computed)[number]) => toMoney(used.filter((u) => u.saleLineId === c.line.id).reduce((s, u) => s.minus(u.costTotal), dec(c.line.costTotal)));
        const ref = { reason: `Refund ${refundNo} of ${sale.saleNo}: ${input.reason}`, referenceType: 'refund', referenceId: refund.id, referenceNo: refundNo };
        await applyStockMovements(
          tx,
          this.scope,
          [...computed.map((c) => ({
            productId: c.line.productId,
            locationId: sale.locationId,
            type: 'sale_return' as const,
            quantity: c.quantity,
            cost: back(ownCost(c), c.line.quantity),
            ...ref,
          })),
          ...returned.map((r) => ({ productId: r.u.productId, locationId: sale.locationId, type: 'sale_return' as const, quantity: r.quantity, cost: back(r.u.costTotal, r.u.quantity), ...ref }))],
        );
      }
      const split = receivableCredit.gt(0) ? ` (${toMoney(receivableCredit)} credited to the customer's balance, ${toMoney(payout)} paid by ${input.method})` : '';
      await audit(tx, this.scope, { action: 'sale.refunded', entityType: 'sale', entityId: id, summary: `Refund ${refundNo} of ${total.toString()} on ${sale.saleNo}${split}${input.restock ? ' (restocked)' : ''}: ${input.reason}` });
      await publish(tx, this.scope, 'sale.refunded', { saleId: id, refundId: refund.id });
      return refund.id;
    });
  }

  async get(id: string) {
    const row = await this.repo().detail(id);
    if (!row) throw new NotFoundError('Sale');
    if (row.sale.cashierId !== this.t.userId && !can(this.t, 'sales.view_all')) throw new NotFoundError('Sale');
    const { lines, payments, refunds, change } = row;
    const showCosts = hasFeature(this.t, 'finance.costing', 'read') && can(this.t, 'costing.view');
    // Promotion names for receipts and the sale page (kept even if the promotion is later archived).
    const promoIds = [...new Set(lines.map((l) => l.promotionId).filter((x): x is string => !!x))];
    const promoNames = new Map<string, string>();
    for (const pid of promoIds) {
      const p = await new PromotionRepository(this.scope.db, this.t.organizationId).get(pid);
      if (p) promoNames.set(pid, p.name);
    }
    // Tables and open bills: the table or name of the bill this sale paid, for the receipt.
    const order = row.sale.openOrderId ? await new OpenOrderRepository(this.scope.db, this.t.organizationId).findOrder(row.sale.openOrderId) : null;
    // Recipes: the ingredients each line used (cost only for those who see costs).
    const used = await this.repo().lineIngredients(lines.map((l) => l.id));
    const usedBy = (lineId: string) => used.filter((u) => u.saleLineId === lineId).map((u) => ({ productId: u.productId, name: u.name, quantity: u.quantity, ...(showCosts ? { costTotal: u.costTotal } : {}) }));
    return {
      ...row.sale,
      cashierName: row.cashierName,
      locationName: row.locationName,
      bill: order ? { id: order.id, label: billLabel(order), tableName: order.tableName, name: order.name } : null,
      lines: lines.map((l) => ({ ...(showCosts ? l : { ...l, costTotal: undefined }), promotionName: l.promotionId ? (promoNames.get(l.promotionId) ?? null) : null, ingredients: usedBy(l.id) })),
      payments,
      change,
      totalInSecond: row.sale.secondCurrency && row.sale.secondRate ? inSecond(div(row.sale.total, row.sale.secondRate), row.sale.secondCurrency) : null,
      refunds,
    };
  }

  /** Data for a printable receipt. */
  /** Send the receipt to the sale's customer on Telegram (CRM messages). */
  async telegramReceipt(id: string, deps: { telegram: TelegramApi; serverSecret: string; appUrl: string }) {
    const r = await this.receipt(id);
    if (!r.sale.customerId) throw new BusinessRuleError('This sale has no customer to send the receipt to');
    const m = getCustomerMessenger();
    if (!m) throw new BusinessRuleError('Telegram messages are not available');
    return m.sendTo(this.scope, deps, r.sale.customerId, receiptText(r), `Receipt ${r.sale.saleNo}`);
  }

  async receipt(id: string) {
    const sale = await this.get(id);
    const { org, settings } = await this.repo().receiptSettings();
    return {
      business: { name: org.name, legalName: org.legalName, address: org.address, phone: org.phone, taxId: org.taxId },
      header: settings?.receiptHeader ?? null,
      footer: settings?.receiptFooter ?? 'Thank you for your purchase!',
      sale: { ...sale, lines: sale.lines.map(({ costTotal: _c, ingredients: _i, ...l }) => l) },
      timezone: this.t.organization.timezone,
    };
  }
}
