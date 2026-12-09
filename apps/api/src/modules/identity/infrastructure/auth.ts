import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { tables, type Database } from '@bms/database';
import { and, eq } from 'drizzle-orm';
import type { Env } from '../../../config/env';
import { emailLayout, type EmailSender } from '../../../shared/email';

/** True when "Continue with Google" is configured. */
export const googleSignInEnabled = (env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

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
    // "Continue with Google": signs in a new or existing user. A Google account whose address Google has verified
    // joins the existing user with that email, so it is also how someone who forgot their password gets back in.
    socialProviders: googleSignInEnabled(env)
      ? { google: { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, prompt: 'select_account' } }
      : undefined,
    account: {
      // Our email/password accounts are never verified (no email provider), so linking cannot require it; the
      // hook below makes that safe. Google must still say the address is verified (no trustedProviders).
      accountLinking: { enabled: true, requireLocalEmailVerified: false },
    },
    databaseHooks: {
      account: {
        create: {
          async after(account) {
            if (account.providerId === 'credential') return;
            // Joining Google to an account whose email was never proven: the password may have been set by
            // someone else (who registered with this address first, or the administrator who chose a temporary
            // password). Remove it and end its sessions, so only the Google owner of the address can sign in.
            // They can set a new password from Account settings.
            const [u] = await db.select({ emailVerified: tables.user.emailVerified }).from(tables.user).where(eq(tables.user.id, account.userId));
            if (!u || u.emailVerified) return;
            await db.delete(tables.account).where(and(eq(tables.account.userId, account.userId), eq(tables.account.providerId, 'credential')));
            await db.delete(tables.session).where(eq(tables.session.userId, account.userId));
            await db.update(tables.organizationMembers).set({ mustChangePassword: false }).where(eq(tables.organizationMembers.userId, account.userId));
          },
        },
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
