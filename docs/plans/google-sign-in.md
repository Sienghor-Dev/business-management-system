# Continue with Google

Decided 2026-12-09.

## The problem

"Forgot password?" sends a reset link by email, but staging and production have no email provider (that needs a domain and a Resend account). The link was never sent, and the page still said "Check your email", so people who forgot their password were stuck. The user chose Google sign-in because it is free.

## What it does

* **Sign in** and **Create your business** show **Continue with Google** / **Sign up with Google** when the server has a Google client (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`). The pages ask `GET /api/v1/sign-in-options` → `{ google, passwordResetEmail }`.
* A **new** Google user signs in and lands on *Create your business*, then onboarding, as after registering.
* An **existing** user whose Google account has the same email gets into the same account and businesses. That is how someone who forgot their password gets back in. Google must say the address is verified. Otherwise sign-in returns to `/login?error=account_not_linked` with an explanation.
* **Safety on linking.** Our email/password accounts never proved they own their address (no emails are sent). Anyone could have registered with someone else's address, and an owner chose each staff member's temporary password. So when Google is joined to such an account, the old password and all its sessions are removed and temporary-password flags are cleared. Only the person who owns the Google account can sign in afterwards. The account is then marked verified, so later Google sign-ins change nothing.
* **My account → Password**: someone with no password (Google only) can **Set password** (`POST /api/v1/me/password/new`, refused once a password exists). After that, both ways work.
* **Forgot password?** When email can be delivered, it sends a reset link as before. When it can't, the page explains the ways that work: sign in with Google, or, for staff, ask the owner or a manager to reset the password (Settings → Users → Reset password).

## Setting up the Google client (free)

1. Go to <https://console.cloud.google.com/>, create a project (e.g. "Business Management").
2. **APIs & Services → OAuth consent screen**: choose *External*, fill in the app name and support email, and add the scopes `openid`, `email` and `profile` (no Google review is needed for these). Then **Publish app**. Until it is published, only the test users you list can sign in.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → *Web application*.
   * Authorised JavaScript origins: `https://business-management-system-staging.sienghor.workers.dev`, `https://business-management-system-production.sienghor.workers.dev`, `http://localhost:5180`
   * Authorised redirect URIs: the same origins followed by `/api/v1/auth/callback/google`
4. Copy the client ID and secret into the Worker:
   ```sh
   cd apps/api
   npx wrangler secret put GOOGLE_CLIENT_ID --env staging
   npx wrangler secret put GOOGLE_CLIENT_SECRET --env staging
   # and again with --env production
   ```
   Locally, put both in `apps/api/.dev.vars`.

## Not included

* Linking Google from **My account** while signed in with a password. Signing in with Google does it.
* Other providers (Facebook, Telegram). Better Auth supports more providers if needed.
* Email reset still works as soon as `RESEND_API_KEY` and `EMAIL_FROM` are set.
