import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';
import { PHONE_KEY_SQL } from '../domain/customer-csv';

const { telegramBots, customers, customerGroupMembers, customerMessages, customerMessageRecipients } = tables;
export type Audience = { kind: 'all' | 'group' | 'customer'; groupId?: string; customerId?: string; label: string };

/** The business's Telegram bot, customers' chats with it, and messages sent through it. */
export class MessagingRepository extends TenantRepository {
  async bot() {
    const [b] = await this.db.select().from(telegramBots).where(eq(telegramBots.organizationId, this.organizationId));
    return b ?? null;
  }

  async saveBot(v: { botId: string; username: string; tokenSealed: string; webhookSecret: string; connectedBy: string }) {
    await this.db
      .insert(telegramBots)
      .values({ ...v, organizationId: this.organizationId })
      .onConflictDoUpdate({ target: telegramBots.organizationId, set: { ...v, connectedAt: new Date() } });
  }

  async deleteBot() {
    await this.db.delete(telegramBots).where(eq(telegramBots.organizationId, this.organizationId));
  }

  /** Chats belong to a bot: another bot (or none) means every customer must join again. */
  async clearLinks() {
    await this.db
      .update(customers)
      .set({ telegramChatId: null, telegramLinkedAt: null, telegramLinkCode: null })
      .where(and(eq(customers.organizationId, this.organizationId), isNotNull(customers.telegramChatId)));
  }

  async linkedCount() {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(customers).where(and(eq(customers.organizationId, this.organizationId), isNotNull(customers.telegramChatId), eq(customers.active, true)));
    return Number(r?.n ?? 0);
  }

  /** The customer's personal join code (made once, kept until they join). */
  async linkCode(customerId: string) {
    const [c] = await this.db.select({ code: customers.telegramLinkCode }).from(customers).where(and(eq(customers.id, customerId), eq(customers.organizationId, this.organizationId)));
    if (c?.code) return c.code;
    const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
    await this.db.update(customers).set({ telegramLinkCode: code }).where(and(eq(customers.id, customerId), eq(customers.organizationId, this.organizationId)));
    return code;
  }

  async unlinkCustomer(customerId: string) {
    await this.db.update(customers).set({ telegramChatId: null, telegramLinkedAt: null }).where(and(eq(customers.id, customerId), eq(customers.organizationId, this.organizationId)));
  }

  /** Active customers who joined, in the audience. */
  async audience(a: Audience) {
    const base = and(eq(customers.organizationId, this.organizationId), isNotNull(customers.telegramChatId), eq(customers.active, true));
    const q = this.db.select({ id: customers.id, chatId: customers.telegramChatId }).from(customers);
    const rows =
      a.kind === 'group'
        ? await q.innerJoin(customerGroupMembers, and(eq(customerGroupMembers.customerId, customers.id), eq(customerGroupMembers.groupId, a.groupId!))).where(base)
        : await q.where(a.kind === 'customer' ? and(base, eq(customers.id, a.customerId!)) : base);
    return rows.map((r) => ({ id: r.id, chatId: r.chatId! }));
  }

  async createMessage(v: { body: string; audience: Audience; kind: 'message' | 'receipt'; createdBy: string }, recipients: { id: string; chatId: string }[]) {
    const [m] = await this.db.insert(customerMessages).values({ ...v, total: recipients.length, organizationId: this.organizationId }).returning();
    await this.db.insert(customerMessageRecipients).values(recipients.map((r) => ({ messageId: m!.id, customerId: r.id, chatId: r.chatId, organizationId: this.organizationId })));
    return m!;
  }

  async message(id: string) {
    const [m] = await this.db.select().from(customerMessages).where(and(eq(customerMessages.id, id), eq(customerMessages.organizationId, this.organizationId)));
    return m ?? null;
  }

  async messages(limit = 50) {
    return this.db.select().from(customerMessages).where(and(eq(customerMessages.organizationId, this.organizationId), eq(customerMessages.kind, 'message'))).orderBy(desc(customerMessages.createdAt)).limit(limit);
  }

  async pending(messageId: string, limit: number) {
    return this.db
      .select({ customerId: customerMessageRecipients.customerId, chatId: customerMessageRecipients.chatId })
      .from(customerMessageRecipients)
      .where(and(eq(customerMessageRecipients.messageId, messageId), eq(customerMessageRecipients.status, 'pending')))
      .orderBy(asc(customerMessageRecipients.customerId))
      .limit(limit);
  }

  async markRecipient(messageId: string, customerId: string, status: 'sent' | 'failed', error: string | null = null) {
    await this.db
      .update(customerMessageRecipients)
      .set({ status, error, sentAt: status === 'sent' ? new Date() : null })
      .where(and(eq(customerMessageRecipients.messageId, messageId), eq(customerMessageRecipients.customerId, customerId), eq(customerMessageRecipients.status, 'pending')));
  }

  /** Counts from the recipients; sent once no one is left to try. */
  async settle(messageId: string) {
    const [c] = rowsOf<{ sent: number; failed: number; pending: number }>(
      await this.db.execute(sql`
        SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'failed')::int AS failed,
               count(*) FILTER (WHERE status = 'pending')::int AS pending
        FROM customer_message_recipients WHERE message_id = ${messageId}`),
    );
    const done = (c?.pending ?? 0) === 0;
    const [m] = await this.db
      .update(customerMessages)
      .set({ sent: c?.sent ?? 0, failed: c?.failed ?? 0, status: done ? 'sent' : 'sending', finishedAt: done ? sql`coalesce(${customerMessages.finishedAt}, now())` : null })
      .where(eq(customerMessages.id, messageId))
      .returning();
    return { ...m!, pending: c?.pending ?? 0 };
  }

  async failedRecipients(messageId: string) {
    return this.db
      .select({ customerId: customerMessageRecipients.customerId, name: customers.name, error: customerMessageRecipients.error })
      .from(customerMessageRecipients)
      .innerJoin(customers, eq(customers.id, customerMessageRecipients.customerId))
      .where(and(eq(customerMessageRecipients.messageId, messageId), eq(customerMessageRecipients.status, 'failed')))
      .limit(100);
  }
}

/**
 * What Telegram's webhook needs, before any user is signed in: it knows only the business (from the URL) and
 * the chat. Every query is still limited to that business.
 */
export class TelegramInbox {
  constructor(
    private readonly db: DbExecutor,
    private readonly organizationId: string,
  ) {}

  async bot() {
    const [b] = await this.db.select().from(telegramBots).where(eq(telegramBots.organizationId, this.organizationId));
    return b ?? null;
  }

  async businessName() {
    const [o] = await this.db.select({ name: tables.organizations.name }).from(tables.organizations).where(eq(tables.organizations.id, this.organizationId));
    return o?.name ?? '';
  }

  async byLinkCode(code: string) {
    const [c] = await this.db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.organizationId, this.organizationId), eq(customers.telegramLinkCode, code)));
    return c ?? null;
  }

  async byPhoneKey(key: string) {
    const [c] = rowsOf<{ id: string; name: string }>(
      await this.db.execute(sql`SELECT c.id, c.name FROM customers c WHERE c.organization_id = ${this.organizationId} AND c.phone IS NOT NULL AND ${sql.raw(PHONE_KEY_SQL('c.phone'))} = ${key} ORDER BY c.active DESC, c.created_at LIMIT 1`),
    );
    return c ?? null;
  }

  async addCustomer(name: string, phone: string) {
    const [c] = await this.db.insert(customers).values({ organizationId: this.organizationId, name, phone, notes: 'Joined on Telegram' }).returning({ id: customers.id, name: customers.name });
    return c!;
  }

  /** One chat, one customer: linking moves the chat from anyone else in this business. */
  async link(customerId: string, chatId: string) {
    await this.unlinkChat(chatId);
    await this.db
      .update(customers)
      .set({ telegramChatId: chatId, telegramLinkedAt: new Date(), telegramLinkCode: null })
      .where(and(eq(customers.id, customerId), eq(customers.organizationId, this.organizationId)));
  }

  async unlinkChat(chatId: string) {
    const rows = await this.db
      .update(customers)
      .set({ telegramChatId: null, telegramLinkedAt: null })
      .where(and(eq(customers.organizationId, this.organizationId), eq(customers.telegramChatId, chatId)))
      .returning({ id: customers.id });
    return rows.length;
  }

  async byChat(chatId: string) {
    const [c] = await this.db.select({ id: customers.id, name: customers.name }).from(customers).where(and(eq(customers.organizationId, this.organizationId), eq(customers.telegramChatId, chatId)));
    return c ?? null;
  }
}
