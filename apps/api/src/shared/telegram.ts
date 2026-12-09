/**
 * Telegram Bot API, as the business's own bot (Pro: customer messaging). Injected so tests use a fake.
 * Each business brings its bot token from @BotFather; nothing is shared between businesses.
 */
export class TelegramError extends Error {
  constructor(message: string, readonly code: number, readonly retryAfter: number | null = null) {
    super(message);
  }
}

export interface TelegramApi {
  call<T = unknown>(token: string, method: string, body?: Record<string, unknown>): Promise<T>;
}

export const telegramHttp: TelegramApi = {
  async call<T>(token: string, method: string, body: Record<string, unknown> = {}) {
    let res: Response;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw new TelegramError('Telegram could not be reached. Try again in a moment.', 0);
    }
    const json = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } } | null;
    if (!json?.ok) throw new TelegramError(json?.description ?? `Telegram answered ${res.status}`, json?.error_code ?? res.status, json?.parameters?.retry_after ?? null);
    return json.result as T;
  },
};
