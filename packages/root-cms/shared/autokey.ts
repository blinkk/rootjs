const AUTOKEY_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Generates a random alphanumeric key of length `len` (default 6). */
export function autokey(len?: number): string {
  const size = len || 6;
  const charsLength = AUTOKEY_CHARS.length;
  let result = '';
  for (let i = 0; i < size; i++) {
    result += AUTOKEY_CHARS.charAt(Math.floor(Math.random() * charsLength));
  }
  return result;
}
