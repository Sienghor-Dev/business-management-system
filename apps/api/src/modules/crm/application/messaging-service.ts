import { BusinessRuleError, NotFoundError } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { seal, unseal } from '../../../shared/secret-box';
import { TelegramError, type TelegramApi } from '../../../shared/telegram';
import { CrmRepository } from '../infrastructure/crm-repository';
import { GroupRepository } from '../infrastructure/group-repository';
import { MessagingRepository, type Audience } from '../infrastructure/messaging-repository';

/** What the service needs from outside the request's database: Telegram, the server secret, the app's address. */
export interface MessagingDeps { telegram: TelegramApi; serverSecret: string; appUrl: string }

/** Messages sent per request: Cloudflare's free plan allows 50 outside calls per request. */
export const BATCH = 25;
const PURPOSE = 'telegram-bot-token';

/**
 * Telegram messages (Pro). The business connects its own bot; customers join by pressing Start (their personal
 * link, or the shop's link and sharing their phone number) and leave with /stop. Messages go to everyone who
 * joined, a group, or one customer, and are sent in batches the app asks for until all are tried.
 */
export class MessagingService {
  constructor(
    private readonly scope: ServiceScope,
    private readonly deps: MessagingDeps,
  ) {}
  private get t() {
    return this.scope.tenant;
  }
  private repo(db = this.scope.db) {
    return new MessagingRepository(db, this.t.organizationId);
  }

  async status() {
    const bot = await this.repo().bot();
    if (!bot) return { connected: false as const, username: null, joinLink: null, linkedCount: 0 };
    return { connected: true as const, username: bot.username, joinLink: `https://t.me/${bot.username}?start=join`, linkedCount: await this.repo().linkedCount(), connectedAt: bot.connectedAt.toISOString() };
  }

  private async tokenOf() {
    const bot = await this.repo().bot();
    if (!bot) throw new BusinessRuleError('Connect the business’s Telegram bot first (Customers → Telegram)');
    return { bot, token: await unseal(this.deps.serverSecret, PURPOSE, bot.tokenSealed) };
  }

  private telegramProblem(e: unknown): never {
    if (e instanceof TelegramError) {
      if (e.code === 401 || e.code === 404) throw new BusinessRuleError('Telegram did not accept this token. Copy it again from @BotFather.');
      throw new BusinessRuleError(`Telegram: ${e.message}`);
    }
    throw e;
  }

  /** Check the token with Telegram, point the bot at this app, and keep the token sealed. */
  async connect(token: string) {
    let me: { id: number; username?: string; is_bot: boolean };
    try {
      me = await this.deps.telegram.call(token, 'getMe');
    } catch (e) {
      this.telegramProblem(e);
    }
    if (!me.is_bot || !me.username) throw new BusinessRuleError('This token is not a bot’s token.');
    const webhookSecret = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    try {
      await this.deps.telegram.call(token, 'setWebhook', {
        url: `${new URL(this.deps.appUrl).origin}/api/v1/telegram/webhook/${this.t.organizationId}`,
        secret_token: webhookSecret,
        allowed_updates: ['message', 'my_chat_member'],
        drop_pending_updates: true,
      });
    } catch (e) {
      this.telegramProblem(e);
    }
    const before = await this.repo().bot();
    await this.scope.db.transaction(async (tx) => {
      if (before && before.botId !== String(me.id)) await this.repo(tx).clearLinks();
      await this.repo(tx).saveBot({ botId: String(me.id), username: me.username!, tokenSealed: await seal(this.deps.serverSecret, PURPOSE, token), webhookSecret, connectedBy: this.t.userId });
      await audit(tx, this.scope, { action: 'telegram.connected', entityType: 'telegram_bot', entityId: this.t.organizationId, summary: `Telegram bot @${me.username} connected` });
    });
    return this.status();
  }

  /** Stop using the bot: customers' chats with it are forgotten. */
  async disconnect() {
    const bot = await this.repo().bot();
    if (!bot) return this.status();
    try {
      await this.deps.telegram.call(await unseal(this.deps.serverSecret, PURPOSE, bot.tokenSealed), 'deleteWebhook');
    } catch {
      /* the bot may have been deleted already: forget it anyway */
    }
    await this.scope.db.transaction(async (tx) => {
      await this.repo(tx).clearLinks();
      await this.repo(tx).deleteBot();
      await audit(tx, this.scope, { action: 'telegram.disconnected', entityType: 'telegram_bot', entityId: this.t.organizationId, summary: `Telegram bot @${bot.username} disconnected` });
    });
    return this.status();
  }

  /** The customer's personal link: opening it and pressing Start links their Telegram to their profile. */
  async linkFor(customerId: string) {
    const { bot } = await this.tokenOf();
    const c = await new CrmRepository(this.scope.db, this.t.organizationId).find(customerId);
    if (!c) throw new NotFoundError('Customer');
    return { link: `https://t.me/${bot.username}?start=${await this.repo().linkCode(customerId)}`, linked: !!c.telegramChatId };
  }

  async unlink(customerId: string) {
    const c = await new CrmRepository(this.scope.db, this.t.organizationId).find(customerId);
    if (!c) throw new NotFoundError('Customer');
    await this.scope.db.transaction(async (tx) => {
      await this.repo(tx).unlinkCustomer(customerId);
      await audit(tx, this.scope, { action: 'telegram.unlinked', entityType: 'customer', entityId: customerId, summary: `"${c.name}" no longer gets Telegram messages` });
    });
    return { linked: false };
  }

  private async audienceOf(a: { kind: 'all' } | { kind: 'group'; groupId: string } | { kind: 'customer'; customerId: string }): Promise<Audience> {
    if (a.kind === 'all') return { kind: 'all', label: 'Everyone on Telegram' };
    if (a.kind === 'group') {
      const g = await new GroupRepository(this.scope.db, this.t.organizationId).find(a.groupId);
      if (!g) throw new NotFoundError('Customer group');
      return { kind: 'group', groupId: g.id, label: g.name };
    }
    const c = await new CrmRepository(this.scope.db, this.t.organizationId).find(a.customerId);
    if (!c) throw new NotFoundError('Customer');
    return { kind: 'customer', customerId: c.id, label: c.name };
  }

  /** A message to send: who gets it is fixed now (customers who joined); `send` delivers it in batches. */
  async create(input: { body: string; audience: { kind: 'all' } | { kind: 'group'; groupId: string } | { kind: 'customer'; customerId: string } }) {
    await this.tokenOf();
    const audience = await this.audienceOf(input.audience);
    const recipients = await this.repo().audience(audience);
    if (!recipients.length) throw new BusinessRuleError(audience.kind === 'customer' ? `${audience.label} has not joined on Telegram yet` : audience.kind === 'group' ? `No one in "${audience.label}" has joined on Telegram yet` : 'No customer has joined on Telegram yet');
    return this.scope.db.transaction(async (tx) => {
      const m = await this.repo(tx).createMessage({ body: input.body, audience, kind: 'message', createdBy: this.t.userId }, recipients);
      await audit(tx, this.scope, { action: 'customer_message.created', entityType: 'customer_message', entityId: m.id, summary: `Telegram message to ${audience.label} (${recipients.length})` });
      return { ...m, pending: recipients.length };
    });
  }

  /**
   * Send the next batch. Customers who blocked the bot are marked failed and unlinked. When Telegram says
   * to slow down, the batch stops and `retryAfter` (seconds) tells the app when to ask again.
   */
  async send(messageId: string) {
    const m = await this.repo().message(messageId);
    if (!m) throw new NotFoundError('Message');
    if (m.status === 'sent') return { ...(await this.repo().settle(messageId)), retryAfter: null, failures: await this.repo().failedRecipients(messageId) };
    const { token } = await this.tokenOf();
    let retryAfter: number | null = null;
    for (const r of await this.repo().pending(messageId, BATCH)) {
      try {
        await this.deps.telegram.call(token, 'sendMessage', { chat_id: r.chatId, text: m.body, disable_web_page_preview: m.kind === 'receipt' });
        await this.repo().markRecipient(messageId, r.customerId, 'sent');
      } catch (e) {
        if (e instanceof TelegramError && e.code === 429) {
          retryAfter = e.retryAfter ?? 5;
          break;
        }
        if (e instanceof TelegramError && (e.code === 403 || e.code === 400)) {
          // Blocked the bot, or the chat is gone: they no longer get messages.
          await this.repo().markRecipient(messageId, r.customerId, 'failed', e.code === 403 ? 'Blocked the bot' : e.message);
          if (e.code === 403) await this.repo().unlinkCustomer(r.customerId);
          continue;
        }
        if (e instanceof TelegramError && e.code === 0) {
          retryAfter = 5;
          break;
        }
        await this.repo().markRecipient(messageId, r.customerId, 'failed', e instanceof Error ? e.message.slice(0, 200) : 'Not sent');
      }
    }
    const settled = await this.repo().settle(messageId);
    return { ...settled, retryAfter, failures: settled.pending ? [] : await this.repo().failedRecipients(messageId) };
  }

  list() {
    return this.repo().messages();
  }

  /** A receipt (or other text) to one customer, sent at once. */
  async sendTo(customerId: string, text: string, label: string) {
    await this.tokenOf();
    const recipients = await this.repo().audience({ kind: 'customer', customerId, label });
    if (!recipients.length) throw new BusinessRuleError('This customer has not joined on Telegram yet');
    const m = await this.repo().createMessage({ body: text, audience: { kind: 'customer', customerId, label }, kind: 'receipt', createdBy: this.t.userId }, recipients);
    const r = await this.send(m.id);
    if (!r.sent) throw new BusinessRuleError(r.failures[0]?.error ? `Not sent: ${r.failures[0].error}` : 'Not sent. Try again in a moment.');
    return { sent: true };
  }
}
