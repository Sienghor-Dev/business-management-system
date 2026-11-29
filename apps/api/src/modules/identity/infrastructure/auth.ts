import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { tables, type Database } from '@bms/database';
import { and, eq } from 'drizzle-orm';
import type { Env } from '../../../config/env';
import { emailLayout, type EmailSender } from '../../../shared/email';

export function createAuth(db: Database, env: Env, email: EmailSender) {
  const secure = env.ENVIRONMENT === 'production' || env.ENVIRONMENT === 'staging';
  return betterAuth({
    appName: 'Business Management System',
    baseURL: env.APP_URL,
    basePath: '/api/v1/auth',
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.APP_URL],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: tables.user, session: tables.session, account: tables.account, verification: tables.verification },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url }) {
        // `url` is Better Auth's callback; it redirects to our /reset-password page with the token.
        // Invited staff (who have never chosen a password) get invitation wording.
        const invitedTo = await db
          .select({ name: tables.organizations.name })
          .from(tables.organizationMembers)
          .innerJoin(tables.organizations, eq(tables.organizations.id, tables.organizationMembers.organizationId))
          .where(and(eq(tables.organizationMembers.userId, user.id), eq(tables.organizationMembers.mustChangePassword, true)));
        const invited = invitedTo.length > 0;
        const { html, text } = emailLayout({
          heading: invited ? `You've been invited to ${invitedTo.map((o) => o.name).join(', ')}` : 'Set your password',
          intro: invited
            ? `Hi ${user.name}, an administrator created an account for you. Choose a password to sign in. The link works once and expires in 1 hour.`
            : `Hi ${user.name}, use the button below to choose a new password. The link works once and expires in 1 hour.`,
          actionLabel: 'Choose a password',
          actionUrl: url,
          footer: "If you didn't ask for this, you can ignore this email — your password won't change.",
        });
        await email.send({ to: user.email, subject: invited ? 'Your account is ready — choose a password' : 'Set your password', text, html });
      },
      async onPasswordReset({ user }) {
        // A password chosen through the emailed link replaces any temporary password.
        await db.update(tables.organizationMembers).set({ mustChangePassword: false }).where(eq(tables.organizationMembers.userId, user.id));
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      // No cookie cache: every request checks the session row, so password resets,
      // "sign out everywhere" and revocations take effect immediately (one indexed query).
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: secure,
      defaultCookieAttributes: { sameSite: 'lax', httpOnly: true, secure },
    },
    // Abuse protection for auth endpoints is enforced by the Cloudflare rate limiting binding (see middleware).
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
