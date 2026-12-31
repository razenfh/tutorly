import * as Crypto from 'expo-crypto';
export const bytes = (n) => Crypto.getRandomBytes(n);
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newCode() { const b = bytes(10); let o = ''; for (let i = 0; i < 10; i++) o += ALPHA[b[i] % ALPHA.length]; return o; }
export function newKey() {
  const b = bytes(24); const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let o = ''; for (let i = 0; i < 24; i++) o += A[b[i] % 64]; return o;
}
/* PKCE: verifier остаётся в приложении, в браузер уходит только его SHA-256 */
export async function newPkce() {
  const verifier = newKey() + newKey();
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  return { verifier, challenge: hash.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
}
export const showCode = (c) => String(c || '').replace(/^(.{4})(.{4})(.*)$/, '$1-$2-$3');
