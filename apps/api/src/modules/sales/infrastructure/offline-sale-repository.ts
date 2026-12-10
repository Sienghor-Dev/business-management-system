import { and, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { NotFoundError } from '@bms/shared';
import { TenantRepository } from '../../../shared/repository';
import { rowsOf } from '../../../shared/sequences';

type IssueValues = Omit<typeof tables.offlineSaleIssues.$inferInsert, 'organizationId'>;

/** Offline selling (Advanced POS): flags on synced sales, refused sales kept as issues, and their review. */
export class OfflineSaleRepository extends TenantRepository {
  async findIssueByKey(key: string) {
    const [r] = await this.db
      .select({ id: tables.offlineSaleIssues.id, reason: tables.offlineSaleIssues.reason })
      .from(tables.offlineSaleIssues)
      .where(and(eq(tables.offlineSaleIssues.organizationId, this.organizationId), eq(tables.offlineSaleIssues.idempotencyKey, key)));
    return r ?? null;
  }

  /** Idempotent per key: a till that sends the same refused sale twice gets the first issue back. */
  async insertIssue(values: IssueValues) {
    const [row] = await this.db
      .insert(tables.offlineSaleIssues)
      .values({ ...values, organizationId: this.organizationId })
      .onConflictDoNothing()
      .returning({ id: tables.offlineSaleIssues.id, reason: tables.offlineSaleIssues.reason });
    if (row) return { ...row, created: true };
    const existing = await this.findIssueByKey(values.idempotencyKey);
    if (!existing) throw new NotFoundError('Offline sale issue');
    return { ...existing, created: false };
  }

  async flag(saleId: string, flags: string[]) {
    await this.db
      .update(tables.sales)
      .set({ offlineFlags: flags })
      .where(and(eq(tables.sales.id, saleId), eq(tables.sales.organizationId, this.organizationId)));
  }

  async allowsNegativeStock() {
    const [s] = await this.db
      .select({ allow: tables.organizationSettings.allowNegativeStock })
      .from(tables.organizationSettings)
      .where(eq(tables.organizationSettings.organizationId, this.organizationId));
    return s?.allow ?? false;
  }

  /** One unread "offline sales to review" notification at a time. */
  async notifyReview() {
    const open = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        SELECT id FROM notifications
        WHERE organization_id = ${this.organizationId} AND type = 'offline_review' AND read_at IS NULL
        LIMIT 1`),
    );
    if (open.length) return;
    await this.db.insert(tables.notifications).values({
      organizationId: this.organizationId,
      type: 'offline_review',
      title: 'Offline sales to review',
      body: 'Sales made while the till was offline need a look.',
      data: { path: '/sales/offline-review' },
    });
  }

  /** Synced offline sales with something to check, oldest first. */
  async flagged() {
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT s.id, s.sale_no, s.offline_ref, s.completed_at, s.synced_at, s.total::text, s.offline_charged_total::text,
               s.offline_flags, s.currency, u.name AS cashier_name
        FROM sales s JOIN "user" u ON u.id = s.cashier_id
        WHERE s.organization_id = ${this.organizationId} AND cardinality(s.offline_flags) > 0 AND s.offline_reviewed_at IS NULL
        ORDER BY s.completed_at
        LIMIT 200`),
    );
    return rows.map((r) => ({
      id: r.id as string, saleNo: r.sale_no as string, offlineRef: r.offline_ref as string, soldAt: r.completed_at, syncedAt: r.synced_at,
      total: r.total as string, chargedTotal: r.offline_charged_total as string | null, flags: r.offline_flags as string[], currency: r.currency as string,
      cashierName: r.cashier_name as string,
    }));
  }

  /** Offline sales the server could not record and nobody has dealt with yet. */
  async openIssues() {
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT i.id, i.offline_ref, i.sold_at, i.created_at, i.charged_total::text, i.reason, i.payload, u.name AS cashier_name
        FROM offline_sale_issues i JOIN "user" u ON u.id = i.cashier_id
        WHERE i.organization_id = ${this.organizationId} AND i.resolved_at IS NULL
        ORDER BY i.sold_at
        LIMIT 200`),
    );
    return rows.map((r) => ({
      id: r.id as string, offlineRef: r.offline_ref as string, soldAt: r.sold_at, receivedAt: r.created_at, chargedTotal: r.charged_total as string,
      reason: r.reason as string, payload: r.payload as Record<string, unknown>, cashierName: r.cashier_name as string,
    }));
  }

  async markReviewed(saleId: string, userId: string, note: string | null) {
    const [r] = await this.db
      .update(tables.sales)
      .set({ offlineReviewedAt: new Date(), offlineReviewedBy: userId, offlineReviewNote: note })
      .where(and(eq(tables.sales.id, saleId), eq(tables.sales.organizationId, this.organizationId), sql`cardinality(${tables.sales.offlineFlags}) > 0`, sql`${tables.sales.offlineReviewedAt} IS NULL`))
      .returning({ id: tables.sales.id, saleNo: tables.sales.saleNo });
    return r ?? null;
  }

  async resolveIssue(id: string, userId: string, note: string) {
    const [r] = await this.db
      .update(tables.offlineSaleIssues)
      .set({ resolvedAt: new Date(), resolvedBy: userId, resolutionNote: note })
      .where(and(eq(tables.offlineSaleIssues.id, id), eq(tables.offlineSaleIssues.organizationId, this.organizationId), sql`${tables.offlineSaleIssues.resolvedAt} IS NULL`))
      .returning({ id: tables.offlineSaleIssues.id, offlineRef: tables.offlineSaleIssues.offlineRef });
    return r ?? null;
  }
}

/** What the till keeps on the device to sell offline: sellable products, categories and customers. */
export class OfflineSnapshotRepository extends TenantRepository {
  async products() {
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT p.id, p.name, p.sku, p.barcode, p.product_type, p.selling_price::text, p.currency, p.track_inventory, p.min_stock::text,
               p.parent_id, p.category_id, coalesce(p.category_id, parent.category_id) AS promo_category_id, p.tax_code_id,
               coalesce(s.on_hand, 0)::text AS on_hand
        FROM products p
        LEFT JOIN products parent ON parent.id = p.parent_id AND parent.organization_id = p.organization_id
        LEFT JOIN (SELECT product_id, sum(quantity) AS on_hand FROM inventory_balances WHERE organization_id = ${this.organizationId} GROUP BY product_id) s ON s.product_id = p.id
        WHERE p.organization_id = ${this.organizationId} AND p.status = 'active' AND NOT p.has_variants AND p.for_sale
        ORDER BY p.name
        LIMIT 5000`),
    );
    return rows.map((r) => ({
      id: r.id as string, name: r.name as string, sku: r.sku as string, barcode: r.barcode as string | null, productType: r.product_type as 'stock' | 'service',
      sellingPrice: r.selling_price as string, currency: r.currency as string, trackInventory: r.track_inventory as boolean, minStock: r.min_stock as string,
      parentId: r.parent_id as string | null, categoryId: r.category_id as string | null, promoCategoryId: r.promo_category_id as string | null,
      taxCodeId: r.tax_code_id as string | null, onHand: r.on_hand as string,
    }));
  }

  async categories() {
    return this.db
      .select({ id: tables.categories.id, name: tables.categories.name, parentId: tables.categories.parentId, active: tables.categories.active })
      .from(tables.categories)
      .where(eq(tables.categories.organizationId, this.organizationId));
  }

  /** Active customers, most recent buyers first (the till searches them by name or phone). */
  async customers() {
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT c.id, c.name, c.phone, c.loyalty_points
        FROM customers c
        LEFT JOIN LATERAL (SELECT max(completed_at) AS last FROM sales s WHERE s.organization_id = c.organization_id AND s.customer_id = c.id) l ON true
        WHERE c.organization_id = ${this.organizationId} AND c.active
        ORDER BY l.last DESC NULLS LAST, c.name
        LIMIT 5000`),
    );
    return rows.map((r) => ({ id: r.id as string, name: r.name as string, phone: r.phone as string | null, loyaltyPoints: Number(r.loyalty_points) }));
  }
}
