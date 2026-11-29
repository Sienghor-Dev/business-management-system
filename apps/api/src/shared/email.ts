import { logger } from './logger';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}
export interface EmailSender {
  /** False when messages cannot actually reach a mailbox (no provider in production). */
  readonly deliverable: boolean;
  send(message: EmailMessage): Promise<void>;
}

/** Resend (https://resend.com) — enabled when RESEND_API_KEY is set. */
export class ResendEmailSender implements EmailSender {
  readonly deliverable = true;
  constructor(private readonly apiKey: string, private readonly from: string) {}
  async send(m: EmailMessage) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: this.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
    });
    if (!res.ok) throw new Error(`Email provider rejected the message (${res.status})`);
  }
}

/** Development: print the message so links can be followed locally. Never used in production. */
export class ConsoleEmailSender implements EmailSender {
  readonly deliverable = true;
  async send(m: EmailMessage) {
    console.warn(`\n[email to ${m.to}] ${m.subject}\n${m.text}\n`);
  }
}

/** Production without a provider: refuse quietly, never log the content (it may contain reset tokens). */
export class DisabledEmailSender implements EmailSender {
  readonly deliverable = false;
  async send(m: EmailMessage) {
    logger.warn('email_not_configured', { subject: m.subject });
  }
}

/** Tests: capture messages. */
export class MemoryEmailSender implements EmailSender {
  readonly deliverable = true;
  readonly sent: EmailMessage[] = [];
  async send(m: EmailMessage) {
    this.sent.push(m);
  }
}

export function emailSenderFromEnv(env: { ENVIRONMENT: string; RESEND_API_KEY?: string; EMAIL_FROM?: string }): EmailSender {
  if (env.RESEND_API_KEY) return new ResendEmailSender(env.RESEND_API_KEY, env.EMAIL_FROM ?? 'Business Management <no-reply@example.com>');
  return env.ENVIRONMENT === 'development' ? new ConsoleEmailSender() : new DisabledEmailSender();
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Minimal, accessible transactional template (no images, no tracking). */
export function emailLayout(opts: { heading: string; intro: string; actionLabel: string; actionUrl: string; footer: string }): { html: string; text: string } {
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px"><tr><td style="padding:32px">
<h1 style="font-size:20px;margin:0 0 12px">${escape(opts.heading)}</h1>
<p style="font-size:15px;line-height:1.6;margin:0 0 24px;color:#334155">${escape(opts.intro)}</p>
<a href="${escape(opts.actionUrl)}" style="display:inline-block;background:#4338ca;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${escape(opts.actionLabel)}</a>
<p style="font-size:13px;line-height:1.5;color:#64748b;margin:24px 0 0">${escape(opts.footer)}</p>
</td></tr></table></body></html>`;
  return { html, text: `${opts.heading}\n\n${opts.intro}\n\n${opts.actionLabel}: ${opts.actionUrl}\n\n${opts.footer}` };
}
