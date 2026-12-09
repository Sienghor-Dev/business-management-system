import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../../config/env';
import { sameSecret } from '../../../shared/secret-box';
import { phoneKey } from '../domain/customer-csv';
import { TelegramInbox } from '../infrastructure/messaging-repository';

interface TgUser { id: number; first_name?: string; last_name?: string }
interface TgMessage { chat: { id: number; type: string }; from?: TgUser; text?: string; contact?: { phone_number: string; first_name?: string; last_name?: string; user_id?: number } }
interface TgUpdate { message?: TgMessage; my_chat_member?: { chat: { id: number; type: string }; new_chat_member: { status: string } } }

/** Answer in the webhook's own response (no extra call to Telegram). */
const reply = (chatId: number, text: string, extra: Record<string, unknown> = {}) => ({ method: 'sendMessage', chat_id: chatId, text, ...extra });
const removeKeyboard = { reply_markup: { remove_keyboard: true } };

/**
 * Telegram calls this for every message to a business's bot (public; Telegram proves itself with the secret
 * set when the bot was connected). /start <code> links a customer's own link; /start alone asks for the phone
 * number, which links the customer who has it or adds them; /stop (or blocking the bot) unlinks.
 */
export const telegramWebhook = new Hono<AppEnv>().post('/telegram/webhook/:orgId', async (c) => {
  const orgId = z.uuid().safeParse(c.req.param('orgId'));
  if (!orgId.success) return c.json({ ok: false }, 404);
  const inbox = new TelegramInbox(c.get('db'), orgId.data);
  const bot = await inbox.bot();
  const secret = c.req.header('x-telegram-bot-api-secret-token') ?? '';
  if (!bot || !sameSecret(secret, bot.webhookSecret)) return c.json({ ok: false }, 401);

  const update = (await c.req.json().catch(() => ({}))) as TgUpdate;
  // Blocked the bot: no more messages.
  if (update.my_chat_member && update.my_chat_member.chat.type === 'private' && ['kicked', 'left'].includes(update.my_chat_member.new_chat_member.status)) {
    await inbox.unlinkChat(String(update.my_chat_member.chat.id));
    return c.json({});
  }
  const msg = update.message;
  if (!msg || msg.chat.type !== 'private') return c.json({});
  const chatId = msg.chat.id;
  const business = await inbox.businessName();
  const welcome = (name: string) => `Hello ${name}! You will now get receipts and news from ${business} here. Send /stop at any time to stop.`;
  const text = (msg.text ?? '').trim();

  if (text.startsWith('/start')) {
    const code = text.slice(6).trim();
    if (code && code !== 'join') {
      const customer = await inbox.byLinkCode(code);
      if (customer) {
        await inbox.link(customer.id, String(chatId));
        return c.json(reply(chatId, welcome(customer.name), removeKeyboard));
      }
    }
    const already = await inbox.byChat(String(chatId));
    if (already) return c.json(reply(chatId, `You are already set up, ${already.name}. Send /stop to stop getting messages.`, removeKeyboard));
    return c.json(
      reply(chatId, `Welcome to ${business}! Share your phone number to get your receipts and our news here.`, {
        reply_markup: { keyboard: [[{ text: 'Share my phone number', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true },
      }),
    );
  }

  if (msg.contact) {
    // Only the person's own number (Telegram fills user_id for one's own contact).
    if (!msg.from || msg.contact.user_id !== msg.from.id) return c.json(reply(chatId, 'Please share your own phone number with the button below.'));
    const digits = msg.contact.phone_number.replace(/\D/g, '');
    const phone = `+${digits}`;
    // Customers in Cambodia are usually saved as 0xx…: try that form too, and save a new customer that way.
    const local = digits.startsWith('855') ? `0${digits.slice(3)}` : null;
    const found = (await inbox.byPhoneKey(phoneKey(phone))) ?? (local ? await inbox.byPhoneKey(phoneKey(local)) : null);
    const name = [msg.contact.first_name, msg.contact.last_name].filter(Boolean).join(' ').trim() || 'Telegram customer';
    const customer = found ?? (await inbox.addCustomer(name.slice(0, 160), local ?? phone));
    await inbox.link(customer.id, String(chatId));
    return c.json(reply(chatId, welcome(customer.name), removeKeyboard));
  }

  if (text === '/stop') {
    const n = await inbox.unlinkChat(String(chatId));
    return c.json(reply(chatId, n ? `You will not get messages from ${business} any more. Send /start to join again.` : 'You are not getting messages. Send /start to join.', removeKeyboard));
  }

  return c.json(reply(chatId, `This is ${business}'s bot for receipts and news. Send /start to join, or /stop to stop.`));
});
