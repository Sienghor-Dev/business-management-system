/**
 * Seal small secrets (a business's bot token) before they are stored: AES-GCM with a key derived from the
 * server's secret, so a copy of the database alone does not reveal them. Format: v1.<iv>.<ciphertext>, base64url.
 */
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function keyFor(serverSecret: string, purpose: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${purpose}:${serverSecret}`));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(serverSecret: string, purpose: string, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(serverSecret, purpose), new TextEncoder().encode(plain)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}

export async function unseal(serverSecret: string, purpose: string, sealed: string) {
  const [v, iv, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !ct) throw new Error('Unknown sealed format');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await keyFor(serverSecret, purpose), unb64(ct));
  return new TextDecoder().decode(plain);
}

/** Compare two secrets in constant time. */
export function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
