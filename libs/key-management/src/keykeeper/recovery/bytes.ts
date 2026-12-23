// Keykeeper: bytes for the recovery code and the user key's signing key
// (DESIGN.md, "Getting back into a personal account"): UTF-8, standard base64
// read strictly, SHA-256, and parts each followed by a zero byte.

const encoder = new TextEncoder();

/** A copy WebCrypto takes: bytes in an ArrayBuffer of their own. */
export function own(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const ZERO = new Uint8Array([0]);

/** Each part followed by a zero byte, strings as UTF-8. */
export function eachThenZero(parts: (string | Uint8Array)[]): Uint8Array<ArrayBuffer> {
  return concat(...parts.flatMap((part) => [typeof part === "string" ? utf8(part) : part, ZERO]));
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a[i] ^ b[i];
  }
  return difference === 0;
}

/** Standard base64, with padding. */
export function toB64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

const STANDARD_B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Standard base64 with its padding, and nothing else: no base64url, no white
 * space, and no bits after the last byte (so each value has one form). Null
 * for anything else.
 */
export function fromB64Strict(text: string): Uint8Array<ArrayBuffer> | null {
  if (!STANDARD_B64.test(text)) {
    return null;
  }
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return toB64(bytes) === text ? bytes : null;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", own(data)));
}
