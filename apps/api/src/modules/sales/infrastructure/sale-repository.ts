import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { NotFoundError } from '@bms/shared';
import { TenantRepository } from '../../../shared/repository';

type Org<T> = Omit<T, 'organizationId'>;
type SaleValues = Org<typeof tables.sales.$inferInsert>;

export class SaleRepository extends TenantRepository {
  private sale(id: string) {
    return and(eq(tables.sales.id, id), eq(tables.sales.organizationId, this.organizationId));
  }

  findProducts(ids: string[]) {
    return this.db.select().from(tables.products).where(and(eq(tables.products.organizationId, this.organizationId), inArray(tables.products.id, ids)));
  }

  async findCustomer(id: string) {
    const [c] = await this.db.select().from(tables.customers).where(and(eq(tables.customers.id, id), eq(tables.customers.organizationId, this.organizationId)));
    return c ?? null;
  }

  async findByIdempotencyKey(key: string) {
    const [s] = await this.db.select({ id: tables.sales.id }).from(tables.sales).where(and(eq(tables.sales.organizationId, this.organizationId), eq(tables.sales.idempotencyKey, key)));
    return s ?? null;
  }

  async insert(values: SaleValues) {
    const [s] = await this.db.insert(tables.sales).values({ ...values, organizationId: this.organizationId }).returning();
    return s!;
  }

  async update(id: string, values: Partial<SaleValues>) {
    await this.db.update(tables.sales).set(values).where(this.sale(id));
  }

  async lock(id: string) {
    const [s] = await this.db.select().from(tables.sales).where(this.sale(id)).for('update');
    if (!s) throw new NotFoundError('Sale');
    return s;
  }

  /** Returns the new line ids in the order given. */
  async insertLines(saleId: string, lines: Org<Omit<typeof tables.saleLines.$inferInsert, 'saleId'>>[]) {
    const rows = await this.db
      .insert(tables.saleLines)
      .values(lines.map((l) => ({ ...l, saleId, organizationId: this.organizationId })))
      .returning({ id: tables.saleLines.id, lineNo: tables.saleLines.lineNo });
    return rows.sort((a, b) => a.lineNo - b.lineNo).map((r) => r.id);
  }

  async insertLineOptions(rows: Org<typeof tables.saleLineOptions.$inferInsert>[]) {
    if (rows.length) await this.db.insert(tables.saleLineOptions).values(rows.map((r) => ({ ...r, organizationId: this.organizationId })));
  }

  /** Recipes (Pro): ingredients each line used, with their cost at the time. */
  async insertLineIngredients(rows: Org<typeof tables.saleLineIngredients.$inferInsert>[]) {
    if (rows.length) await this.db.insert(tables.saleLineIngredients).values(rows.map((r) => ({ ...r, organizationId: this.organizationId })));
  }

  async lineIngredients(lineIds: string[]) {
    if (!lineIds.length) return [];
    return this.db
      .select({ saleLineId: tables.saleLineIngredients.saleLineId, productId: tables.saleLineIngredients.productId, quantity: tables.saleLineIngredients.quantity, costTotal: tables.saleLineIngredients.costTotal, name: tables.products.name })
      .from(tables.saleLineIngredients)
      .innerJoin(tables.products, eq(tables.products.id, tables.saleLineIngredients.productId))
      .where(and(eq(tables.saleLineIngredients.organizationId, this.organizationId), inArray(tables.saleLineIngredients.saleLineId, lineIds)))
      .orderBy(asc(tables.saleLineIngredients.saleLineId), asc(tables.products.name));
  }

  /** Options chosen on these lines, in display order. */
  async lineOptions(lineIds: string[]) {
    if (!lineIds.length) return [];
    return this.db
      .select({ saleLineId: tables.saleLineOptions.saleLineId, optionId: tables.saleLineOptions.optionId, groupName: tables.saleLineOptions.groupName, optionName: tables.saleLineOptions.optionName, priceDelta: tables.saleLineOptions.priceDelta })
      .from(tables.saleLineOptions)
      .where(and(eq(tables.saleLineOptions.organizationId, this.organizationId), inArray(tables.saleLineOptions.saleLineId, lineIds)))
      .orderBy(asc(tables.saleLineOptions.saleLineId), asc(tables.saleLineOptions.sortOrder));
  }

  async insertPayments(saleId: string, payments: Org<Omit<typeof tables.salePayments.$inferInsert, 'saleId'>>[]) {
    if (payments.length) await this.db.insert(tables.salePayments).values(payments.map((p) => ({ ...p, saleId, organizationId: this.organizationId })));
  }

  async insertChange(saleId: string, lines: Org<Omit<typeof tables.saleChange.$inferInsert, 'saleId'>>[]) {
    if (lines.length) await this.db.insert(tables.saleChange).values(lines.map((l) => ({ ...l, saleId, organizationId: this.organizationId })));
  }

  lines(saleId: string) {
    return this.db.select().from(tables.saleLines).where(and(eq(tables.saleLines.organizationId, this.organizationId), eq(tables.saleLines.saleId, saleId))).orderBy(asc(tables.saleLines.lineNo));
  }

  async setLineRefunded(lineId: string, refundedQuantity: string) {
    await this.db.update(tables.saleLines).set({ refundedQuantity }).where(and(eq(tables.saleLines.id, lineId), eq(tables.saleLines.organizationId, this.organizationId)));
  }

  /** Money earlier refunds actually took from each line of a sale (exact sums, not re-derived ratios). */
  async refundedPerLine(saleId: string) {
    const rl = tables.saleRefundLines;
    const rows = await this.db
      .select({
        saleLineId: rl.saleLineId,
        quantity: sql<string>`coalesce(sum(${rl.quantity}), 0)::text`,
        amount: sql<string>`coalesce(sum(${rl.amount}), 0)::text`,
        taxAmount: sql<string>`coalesce(sum(${rl.taxAmount}), 0)::text`,
      })
      .from(rl)
      .innerJoin(tables.saleRefunds, eq(tables.saleRefunds.id, rl.refundId))
      .where(and(eq(rl.organizationId, this.organizationId), eq(tables.saleRefunds.saleId, saleId)))
      .groupBy(rl.saleLineId);
    return new Map(rows.map((r) => [r.saleLineId, r]));
  }

  /** Cash paid out by earlier refunds of a sale (refund total less what was credited to the receivable). */
  async refundPayouts(saleId: string) {
    const r = tables.saleRefunds;
    const [row] = await this.db
      .select({ paidOut: sql<string>`coalesce(sum(${r.total} - ${r.receivableCredit}), 0)::text` })
      .from(r)
      .where(and(eq(r.organizationId, this.organizationId), eq(r.saleId, saleId)));
    return row?.paidOut ?? '0';
  }

  /** Amount settled by tenders at the till (excludes the credit tender and later customer payments). */
  async paidAtSale(saleId: string) {
    const p = tables.salePayments;
    const [row] = await this.db
      .select({ paid: sql<string>`coalesce(sum(${p.amountApplied}) FILTER (WHERE ${p.method} <> 'credit'), 0)::text` })
      .from(p)
      .where(and(eq(p.organizationId, this.organizationId), eq(p.saleId, saleId)));
    return row?.paid ?? '0';
  }

  async insertRefund(values: Org<typeof tables.saleRefunds.$inferInsert>, lines: Org<Omit<typeof tables.saleRefundLines.$inferInsert, 'refundId'>>[]) {
    const [refund] = await this.db.insert(tables.saleRefunds).values({ ...values, organizationId: this.organizationId }).returning();
    await this.db.insert(tables.saleRefundLines).values(lines.map((l) => ({ ...l, refundId: refund!.id, organizationId: this.organizationId })));
    return refund!;
  }

  async findRefundByKey(key: string) {
    const [r] = await this.db.select().from(tables.saleRefunds).where(and(eq(tables.saleRefunds.idempotencyKey, key), eq(tables.saleRefunds.organizationId, this.organizationId)));
    return r ?? null;
  }

  async findRefund(id: string) {
    const [r] = await this.db.select().from(tables.saleRefunds).where(and(eq(tables.saleRefunds.id, id), eq(tables.saleRefunds.organizationId, this.organizationId)));
    return r ?? null;
  }

  /** A sale with cashier/location names, its lines, payments and refunds. */
  async detail(id: string) {
    const [row] = await this.db
      .select({ sale: tables.sales, cashierName: tables.user.name, locationName: tables.locations.name })
      .from(tables.sales)
      .innerJoin(tables.user, eq(tables.user.id, tables.sales.cashierId))
      .innerJoin(tables.locations, eq(tables.locations.id, tables.sales.locationId))
      .where(this.sale(id));
    if (!row) return null;
    const org = this.organizationId;
    const [lines, payments, refunds, change] = await Promise.all([
      this.lines(id),
      this.db.select().from(tables.salePayments).where(and(eq(tables.salePayments.organizationId, org), eq(tables.salePayments.saleId, id))),
      this.db.select().from(tables.saleRefunds).where(and(eq(tables.saleRefunds.organizationId, org), eq(tables.saleRefunds.saleId, id))).orderBy(asc(tables.saleRefunds.createdAt)),
      this.db.select().from(tables.saleChange).where(and(eq(tables.saleChange.organizationId, org), eq(tables.saleChange.saleId, id))).orderBy(desc(tables.saleChange.amountBase)),
    ]);
    const opts = await this.lineOptions(lines.map((l) => l.id));
    const byLine = new Map<string, Omit<(typeof opts)[number], 'saleLineId'>[]>();
    for (const { saleLineId, ...o } of opts) byLine.set(saleLineId, [...(byLine.get(saleLineId) ?? []), o]);
    return { ...row, lines: lines.map((l) => ({ ...l, options: byLine.get(l.id) ?? [] })), payments, refunds, change };
  }

  /** Business details and receipt texts for printing. */
  /** Service charge and tips (tables). */
  async saleSettings() {
    const [s] = await this.db
      .select({ serviceChargePercent: tables.organizationSettings.serviceChargePercent, serviceChargeScope: tables.organizationSettings.serviceChargeScope, tipsEnabled: tables.organizationSettings.tipsEnabled })
      .from(tables.organizationSettings)
      .where(eq(tables.organizationSettings.organizationId, this.organizationId));
    return s ?? { serviceChargePercent: '0', serviceChargeScope: 'bills' as const, tipsEnabled: false };
  }

  /** The product a service charge is sold as: one per business, kept by the system and hidden from lists. */
  async serviceChargeProduct() {
    const find = () => this.db.select().from(tables.products).where(and(eq(tables.products.organizationId, this.organizationId), eq(tables.products.systemKey, 'service_charge')));
    const [found] = await find();
    if (found) return found;
    await this.db
      .insert(tables.products)
      .values({
        organizationId: this.organizationId, name: 'Service charge', sku: `SYS-SERVICE-CHARGE-${this.organizationId.slice(0, 8)}`, productType: 'service',
        trackInventory: false, forSale: false, systemKey: 'service_charge', sellingPrice: '0',
        currency: (await this.db.select({ c: tables.organizations.baseCurrency }).from(tables.organizations).where(eq(tables.organizations.id, this.organizationId)))[0]!.c,
      })
      .onConflictDoNothing();
    return (await find())[0]!;
  }

  async receiptSettings() {
    const [org] = await this.db.select().from(tables.organizations).where(eq(tables.organizations.id, this.organizationId));
    const [settings] = await this.db.select().from(tables.organizationSettings).where(eq(tables.organizationSettings.organizationId, this.organizationId));
    return { org: org!, settings: settings ?? null };
  }
}
