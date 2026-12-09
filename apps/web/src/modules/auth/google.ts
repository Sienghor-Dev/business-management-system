import { api } from '@/app/api';

export interface SignInOptions {
  /** "Continue with Google" is configured on the server. */
  google: boolean;
  /** Reset links can actually be emailed. */
  passwordResetEmail: boolean;
}

let options: Promise<SignInOptions> | null = null;
/** What the sign-in pages can offer (asked once per page load). */
export function signInOptions(): Promise<SignInOptions> {
  options ??= api.get<{ data: SignInOptions }>('/sign-in-options').then((r) => r.data, () => {
    options = null;
    return { google: false, passwordResetEmail: false };
  });
  return options;
}

/** Leaves for Google's account picker; Google sends the browser back to `redirect` (or to create a business, for a new account). */
export async function continueWithGoogle(redirect = '/') {
  const origin = window.location.origin;
  const res = await api.post<{ url: string }>('/auth/sign-in/social', {
    provider: 'google',
    callbackURL: `${origin}${redirect.startsWith('/') ? redirect : '/'}`,
    newUserCallbackURL: `${origin}/select-business`,
    errorCallbackURL: `${origin}/login`,
  });
  window.location.assign(res.url);
}

/** Better Auth returns to /login?error=<code> when Google sign-in fails. */
export function googleErrorMessage(code: string | undefined): string | null {
  if (!code) return null;
  if (code === 'account_not_linked') return 'Google has not verified this email address, so it cannot open the account that uses it. Sign in with your password, or ask your business owner to reset it.';
  if (code === 'access_denied') return null; // they closed Google's window: nothing went wrong
  return 'Signing in with Google did not work. Please try again.';
}
