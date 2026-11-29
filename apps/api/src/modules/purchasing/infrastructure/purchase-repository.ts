import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { tables } from '@bms/database';
import { NotFoundError } from '@bms/shared';
import { rowsOf } from '../../../shared/sequences';
import { likePattern, TenantRepository } from '../../../shared/repository';

type PurchaseRow = typeof tables.purchases.$inferSelect;
type PurchaseInsert = Omit<typeof tables.purchases.$inferInsert, 'organizationId'>;
type LineInsert = Omit<typeof tables.purchaseLines.$inferInsert, 'organizationId' | 'purchaseId'>;

export interface PurchaseListQuery { page: number; pageSize: number; search?: string; supplierId?: string; status: string; paymentStatus?: string; from?: string; to?: string }

export class PurchaseRepository extends TenantRepository {
  async lock(id: string): Promise<PurchaseRow> {
    const [p] = await this.db.select().from(tables.purchases).where(and(eq(tables.purchases.id, id), eq(tables.purchases.organizationId, this.organizationId))).for('update');
    if (!p) throw new NotFoundError('Purchase');
    return p;
  }

  async findSupplier(id: string) {
    const [s] = await this.db.select().from(tables.suppliers).where(and(eq(tables.suppliers.id, id), eq(tables.suppliers.organizationId, this.organizationId)));
    return s ?? null;
  }

  findProducts(ids: string[]) {
    return this.db.select().from(tables.products).where(and(eq(tables.products.organizationId, this.organizationId), inArray(tables.products.id, ids)));
  }

  /** Tax codes of this organization (all, or only the given ids). */
  taxCodes(ids?: string[]) {
    if (ids && !ids.length) return Promise.resolve([] as (typeof tables.taxCodes.$inferSelect)[]);
    const scope = eq(tables.taxCodes.organizationId, this.organizationId);
    return this.db.select().from(tables.taxCodes).where(ids ? and(scope, inArray(tables.taxCodes.id, ids)) : scope);
  }

  async insert(values: PurchaseInsert) {
    const [p] = await this.db.insert(tables.purchases).values({ ...values, organizationId: this.organizationId }).returning();
    return p!;
  }

  async update(id: string, values: Partial<PurchaseInsert>) {
    await this.db.update(tables.purchases).set(values).where(and(eq(tables.purchases.id, id), eq(tables.purchases.organizationId, this.organizationId)));
  }

  /** Replace the lines and additional costs of a draft purchase. */
  async replaceLines(purchaseId: string, lines: LineInsert[], additionalCosts: { description: string; amount: string }[]) {
    await this.db.delete(tables.purchaseLines).where(eq(tables.purchaseLines.purchaseId, purchaseId));
    await this.db.delete(tables.purchaseAdditionalCosts).where(eq(tables.purchaseAdditionalCosts.purchaseId, purchaseId));
    await this.db.insert(tables.purchaseLines).values(lines.map((l) => ({ ...l, purchaseId, organizationId: this.organizationId })));
    if (additionalCosts.length) await this.db.insert(tables.purchaseAdditionalCosts).values(additionalCosts.map((a) => ({ ...a, purchaseId, organizationId: this.organizationId })));
  }

  lines(purchaseId: string) {
    return this.db.select().from(tables.purchaseLines).where(eq(tables.purchaseLines.purchaseId, purchaseId)).orderBy(asc(tables.purchaseLines.lineNo));
  }

  async setLineReceived(lineId: string, receivedQuantity: string) {
    await this.db.update(tables.purchaseLines).set({ receivedQuantity }).where(eq(tables.purchaseLines.id, lineId));
  }

  async setLineReturned(lineId: string, returnedQuantity: string) {
    await this.db.update(tables.purchaseLines).set({ returnedQuantity }).where(eq(tables.purchaseLines.id, lineId));
  }

  async setLastPurchaseCost(productId: string, cost: string) {
    await this.db.update(tables.products).set({ lastPurchaseCost: cost }).where(and(eq(tables.products.id, productId), eq(tables.products.organizationId, this.organizationId)));
  }

  async insertReceipt(values: { purchaseId: string; receiptNo: string; note: string | null; createdBy: string }) {
    const [receipt] = await this.db.insert(tables.purchaseReceipts).values({ ...values, organizationId: this.organizationId }).returning();
    return receipt!;
  }

  async insertReceiptLines(receiptId: string, lines: { purchaseLineId: string; productId: string; quantity: string; unitCostBase: string }[]) {
    await this.db.insert(tables.purchaseReceiptLines).values(lines.map((l) => ({ ...l, receiptId, organizationId: this.organizationId })));
  }

  async insertReturn(values: Omit<typeof tables.purchaseReturns.$inferInsert, 'organizationId'>) {
    const [r] = await this.db.insert(tables.purchaseReturns).values({ ...values, organizationId: this.organizationId }).returning();
    return r!;
  }

  async insertReturnLine(values: Omit<typeof tables.purchaseReturnLines.$inferInsert, 'organizationId'>) {
    await this.db.insert(tables.purchaseReturnLines).values({ ...values, organizationId: this.organizationId });
  }

  async updateReturn(id: string, values: { costTotalBase: string; journalEntryId: string | null }) {
    await this.db.update(tables.purchaseReturns).set(values).where(and(eq(tables.purchaseReturns.id, id), eq(tables.purchaseReturns.organizationId, this.organizationId)));
  }

  async list(q: PurchaseListQuery) {
    const conds: SQL[] = [sql`p.organization_id = ${this.organizationId}`];
    if (q.status !== 'all') conds.push(sql`p.status = ${q.status}`);
    if (q.paymentStatus) conds.push(sql`p.payment_status = ${q.paymentStatus} AND p.status = 'posted'`);
    if (q.supplierId) conds.push(sql`p.supplier_id = ${q.supplierId}`);
    if (q.from) conds.push(sql`p.purchase_date >= ${q.from}`);
    if (q.to) conds.push(sql`p.purchase_date <= ${q.to}`);
    if (q.search) {
      const like = likePattern(q.search);
      conds.push(sql`(p.purchase_no ILIKE ${like} OR p.supplier_invoice_no ILIKE ${like} OR s.name ILIKE ${like})`);
    }
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT p.id, p.purchase_no AS "purchaseNo", p.supplier_invoice_no AS "supplierInvoiceNo", p.purchase_date AS "purchaseDate", p.due_date AS "dueDate",
               p.status, p.receipt_status AS "receiptStatus", p.payment_status AS "paymentStatus", p.currency, p.total::text AS total,
               p.balance_due::text AS "balanceDue", s.name AS "supplierName", count(*) OVER()::int AS total_count
        FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
        WHERE ${sql.join(conds, sql` AND `)}
        ORDER BY p.purchase_date DESC, p.purchase_no DESC
        LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
    );
    return { total: rows.length ? Number(rows[0]!.total_count) : 0, rows: rows.map(({ total_count: _t, ...r }) => r) };
  }

  async detail(id: string) {
    const db = this.db;
    const [row] = await db
      .select({ p: tables.purchases, supplierName: tables.suppliers.name, locationName: tables.locations.name })
      .from(tables.purchases)
      .innerJoin(tables.suppliers, eq(tables.suppliers.id, tables.purchases.supplierId))
      .innerJoin(tables.locations, eq(tables.locations.id, tables.purchases.locationId))
      .where(and(eq(tables.purchases.id, id), eq(tables.purchases.organizationId, this.organizationId)));
    if (!row) throw new NotFoundError('Purchase');
    const [lines, additionalCosts, receipts, returns, payments] = await Promise.all([
      db.select({ l: tables.purchaseLines, productName: tables.products.name, sku: tables.products.sku }).from(tables.purchaseLines).innerJoin(tables.products, eq(tables.products.id, tables.purchaseLines.productId)).where(eq(tables.purchaseLines.purchaseId, id)).orderBy(asc(tables.purchaseLines.lineNo)),
      db.select().from(tables.purchaseAdditionalCosts).where(eq(tables.purchaseAdditionalCosts.purchaseId, id)),
      db.select().from(tables.purchaseReceipts).where(eq(tables.purchaseReceipts.purchaseId, id)).orderBy(asc(tables.purchaseReceipts.createdAt)),
      db.select().from(tables.purchaseReturns).where(eq(tables.purchaseReturns.purchaseId, id)).orderBy(asc(tables.purchaseReturns.createdAt)),
      db.select({ pay: tables.billPayments, account: tables.cashAccounts.name }).from(tables.billPayments).innerJoin(tables.cashAccounts, eq(tables.cashAccounts.id, tables.billPayments.cashAccountId)).where(and(eq(tables.billPayments.organizationId, this.organizationId), eq(tables.billPayments.documentType, 'purchase'), eq(tables.billPayments.documentId, id))),
    ]);
    return {
      ...row.p, supplierName: row.supplierName, locationName: row.locationName,
      lines: lines.map((l) => ({ ...l.l, productName: l.productName, sku: l.sku })),
      additionalCosts, receipts, returns, payments: payments.map((p) => ({ ...p.pay, cashAccountName: p.account })),
    };
  }

  async priceHistory(productId: string) {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT p.purchase_date AS date, p.purchase_no AS "purchaseNo", s.name AS supplier, l.quantity::text AS quantity, l.unit_cost::text AS "unitCost",
               p.currency, l.landed_unit_cost_base::text AS "landedUnitCostBase"
        FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id JOIN suppliers s ON s.id = p.supplier_id
        WHERE l.organization_id = ${this.organizationId} AND l.product_id = ${productId} AND p.status = 'posted'
        ORDER BY p.purchase_date DESC LIMIT 50`),
    );
  }
}
