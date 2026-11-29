const PIN_SALT = 'mallscan-pos-v1-pin:';
const FOUR_DIGIT_PIN_REGEX = /^\d{4}$/;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

/**
 * Validates that the input is strictly a 4-digit numeric PIN.
 */
export function isValidPin(pin: string): boolean {
  return FOUR_DIGIT_PIN_REGEX.test(pin);
}

/**
 * Validates that a stored hash is a 64-character SHA-256 hex digest.
 */
export function isValidPinHash(hash: string | undefined): boolean {
  return typeof hash === 'string' && SHA256_HEX_REGEX.test(hash.trim());
}

/**
 * Hashes a 4-digit Owner PIN using Web Crypto SHA-256 with the fixed app salt.
 * Never persists plaintext PINs.
 */
export async function hashPin(pin: string): Promise<string> {
  if (!isValidPin(pin)) {
    throw new Error('Owner PIN must be exactly 4 numeric digits.');
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }

  const encoder = new TextEncoder();
  const data = encoder.encode(`${PIN_SALT}${pin}`);
  const digestBuffer = await subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digestBuffer);

  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Constant-time string comparison over equal-length hex digests.
 */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies a 4-digit PIN against a stored SHA-256 hex digest.
 */
export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  if (!isValidPin(pin) || !isValidPinHash(storedHash)) {
    return false;
  }
  const computed = await hashPin(pin);
  return timingSafeEqualHex(computed, storedHash.trim().toLowerCase());
}
