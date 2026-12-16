// Keykeeper: composite ML-DSA-87 and ECDSA P-384 signatures (RFC 10073,
// id-MLDSA87-ECDSA-P384-SHA512) for the site rules feed, and a root's
// signature over a feed's signing key with its start and end (DESIGN.md in
// the meta repo, "Quantum-safe encryption", "Signatures", and "Fill rules for
// everyone", "Shipping: a signed feed"). A signature is taken only when both
// halves check, so it holds while either ML-DSA-87 or P-384 does.
//
// As RFC 10073 has it, with M the signed bytes and ctx the use's string, so a
// signature made for one use never passes for another:
//
//   M'         = Prefix || Label || len(ctx) (1 byte) || ctx || SHA-512(M)
//   signature  = ML-DSA-87's over M', with Label as its context (4,627 bytes),
//                then ECDSA P-384's over M' with SHA-384 (DER, at most 104 bytes)
//   public key = ML-DSA-87's (2,592 bytes), then the P-384 point, uncompressed (97 bytes)
//
// ML-DSA-87 is noble's (@noble/post-quantum) and P-384 noble's
// (@noble/curves): WebCrypto has no ML-DSA in the browsers the extension
// supports. SHA-512 is WebCrypto's. The test vectors are the meta repo's
// docs/vectors/signed-releases-v2.json (this folder's copy is checked against
// it in tier 1), made by Go and checked by Node there.

type MlDsa = (typeof import("@noble/post-quantum/ml-dsa.js"))["ml_dsa87"];
type P384 = (typeof import("@noble/curves/nist.js"))["p384"];
let loaded: Promise<{ mlDsa: MlDsa; p384: P384 }> | undefined;

/**
 * noble's ML-DSA-87 and P-384, loaded the first time a signature is checked:
 * noble's packages are ESM only, so only what checks a signature loads them
 * (in jest too). Bundled with the rest ("eager"), never a chunk of its own,
 * which the extension's service worker couldn't load.
 */
function noble(): Promise<{ mlDsa: MlDsa; p384: P384 }> {
  loaded ??= Promise.all([
    import(/* webpackMode: "eager" */ "@noble/post-quantum/ml-dsa.js"),
    import(/* webpackMode: "eager" */ "@noble/curves/nist.js"),
  ]).then(([pq, curves]) => ({ mlDsa: pq.ml_dsa87, p384: curves.p384 }));
  return loaded;
}

export const COMPOSITE_PREFIX = "CompositeAlgorithmSignatures2025";
export const COMPOSITE_LABEL = "COMPSIG-MLDSA87-ECDSA-P384-SHA512";

/** Each use's ctx (DESIGN.md, "Signatures", "What's signed"). */
export const SIGNATURE_CONTEXTS = Object.freeze({
  desktop: "PassBundle desktop release v2",
  agent: "PassBundle agent release v2",
  cli: "PassBundle CLI release v2",
  siteRules: "PassBundle site rules v2",
  signingKey: "PassBundle signing key v1",
});

export const COMPOSITE_PUBLIC_KEY_LENGTH = 2689;
const MLDSA_PUBLIC_KEY_LENGTH = 2592;
const MLDSA_SIGNATURE_LENGTH = 4627;
const MAX_ECDSA_SIGNATURE_LENGTH = 104;
/** The most a .csig file may be: the longest signature's base64 is 6,308 characters. */
export const MAX_COMPOSITE_SIGNATURE_FILE = 8 * 1024;

/** Why a signature isn't taken: not one ("form"), or which half doesn't check. */
export type CompositeRefusal = "form" | "mldsa" | "ecdsa" | "both";

/**
 * Why a root's signature over a signing key isn't taken: its signature (as
 * CompositeRefusal), or, signed, a start or end that isn't a time as
 * 2026-12-06T00:00:00Z or a start after its end ("dates"), a time outside
 * them ("outside"), or something that isn't a public key ("key").
 */
export type CertificateRefusal = CompositeRefusal | "dates" | "outside" | "key";

const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const utf8 = (text: string) => new TextEncoder().encode(text);

/** Strict standard base64 (padded, nothing set past the end), or null. */
function strictBase64(text: string): Uint8Array | null {
  if (typeof text !== "string" || !STRICT_BASE64.test(text)) {
    return null;
  }
  const binary = atob(text);
  return btoa(binary) === text ? Uint8Array.from(binary, (c) => c.charCodeAt(0)) : null;
}

/**
 * A public key as the extension has it built in (standard base64 of 2,689
 * bytes, its P-384 point uncompressed), or null. Whether the point is on the
 * curve is checked with each signature.
 */
export function compositePublicKey(base64: string): Uint8Array | null {
  const bytes = strictBase64(base64);
  return bytes != null &&
    bytes.length === COMPOSITE_PUBLIC_KEY_LENGTH &&
    bytes[MLDSA_PUBLIC_KEY_LENGTH] === 0x04
    ? bytes
    : null;
}

/**
 * A .csig file's signature: strict standard base64 with ASCII white space
 * around it allowed, as the desktop updater reads its files; null for
 * anything else, or a file larger than MAX_COMPOSITE_SIGNATURE_FILE.
 */
export function compositeSignatureBytes(file: string): Uint8Array | null {
  if (typeof file !== "string" || file.length > MAX_COMPOSITE_SIGNATURE_FILE) {
    return null;
  }
  return strictBase64(file.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ""));
}

/** RFC 10073's message representative for `message` signed with `ctx`. */
export async function mPrime(
  ctx: string,
  message: Uint8Array,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<Uint8Array> {
  const ctxBytes = utf8(ctx);
  if (ctxBytes.length > 255) {
    throw new RangeError("a ctx is at most 255 bytes");
  }
  const head = utf8(COMPOSITE_PREFIX + COMPOSITE_LABEL);
  const digest = new Uint8Array(await subtle.digest("SHA-512", new Uint8Array(message)));
  const m = new Uint8Array(head.length + 1 + ctxBytes.length + digest.length);
  m.set(head, 0);
  m[head.length] = ctxBytes.length;
  m.set(ctxBytes, head.length + 1);
  m.set(digest, head.length + 1 + ctxBytes.length);
  return m;
}

/** Whether `der` is exactly a DER ECDSA-Sig-Value: minimal lengths and integers, nothing after. */
export function isStrictDer(der: Uint8Array): boolean {
  let at = 0;
  const length = (): number => {
    const first = der[at++];
    if (first === undefined) {
      return -1;
    }
    if (first < 0x80) {
      return first;
    }
    const long = der[at++];
    return first === 0x81 && long !== undefined && long >= 0x80 ? long : -1;
  };
  if (der[at++] !== 0x30) {
    return false;
  }
  const total = length();
  if (total < 0 || at + total !== der.length) {
    return false;
  }
  for (let i = 0; i < 2; i++) {
    if (der[at++] !== 0x02) {
      return false;
    }
    const l = length();
    if (l <= 0 || at + l > der.length) {
      return false;
    }
    // Positive, and no zero byte it doesn't need.
    if (der[at] & 0x80 || (l > 1 && der[at] === 0 && !(der[at + 1] & 0x80))) {
      return false;
    }
    at += l;
  }
  return at === der.length;
}

/**
 * Whether `signature` is `publicKey`'s (its 2,689 bytes) over `message` for
 * `ctx`: null when both halves check, else why not. Both are always checked,
 * so the answer says which failed.
 */
export async function checkComposite(
  publicKey: Uint8Array,
  ctx: string,
  message: Uint8Array,
  signature: Uint8Array,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<CompositeRefusal | null> {
  if (
    publicKey.length !== COMPOSITE_PUBLIC_KEY_LENGTH ||
    signature.length <= MLDSA_SIGNATURE_LENGTH ||
    signature.length > MLDSA_SIGNATURE_LENGTH + MAX_ECDSA_SIGNATURE_LENGTH
  ) {
    return "form";
  }
  const der = signature.subarray(MLDSA_SIGNATURE_LENGTH);
  if (!isStrictDer(der)) {
    return "form";
  }
  const m = await mPrime(
    ctx === SIGNATURE_CONTEXTS.signingKey ? ctx : SIGNATURE_CONTEXTS.siteRules,
    message,
    subtle,
  );
  const mlChecks = await mldsaHalfChecks(
    publicKey,
    m,
    signature.subarray(0, MLDSA_SIGNATURE_LENGTH),
  );
  const ecChecks = await ecdsaHalfChecks(publicKey, m, der);
  if (mlChecks || ecChecks) {
    return null;
  }
  return !mlChecks && !ecChecks ? "both" : !mlChecks ? "mldsa" : "ecdsa";
}

/** Whether ML-DSA-87's half checks over M', with RFC 10073's label as ML-DSA's own context. */
export async function mldsaHalfChecks(
  publicKey: Uint8Array,
  m: Uint8Array,
  half: Uint8Array,
): Promise<boolean> {
  const { mlDsa } = await noble();
  return attempt(() =>
    mlDsa.verify(half, m, publicKey.subarray(0, MLDSA_PUBLIC_KEY_LENGTH), {
      context: new Uint8Array(0),
    }),
  );
}

/** Whether ECDSA P-384's half (DER) checks over M' with SHA-384. */
export async function ecdsaHalfChecks(
  publicKey: Uint8Array,
  m: Uint8Array,
  der: Uint8Array,
): Promise<boolean> {
  const { p384 } = await noble();
  // lowS: false, where noble's default is true: RFC 10073 has no low-S rule,
  // and the signers don't normalize s (Go's RFC 6979 signing, which made the
  // vectors, and Node's, which the release workflows use), so about half of
  // their valid signatures have the high one. The vectors' "other valid form
  // (n - s)" cases are taken, and need it.
  return attempt(() =>
    p384.verify(der, m, publicKey.subarray(MLDSA_PUBLIC_KEY_LENGTH), {
      prehash: true,
      lowS: true,
      format: "der",
    }),
  );
}

/** checkComposite for a .csig file's contents. */
export async function checkCompositeFile(
  publicKey: Uint8Array,
  ctx: string,
  message: Uint8Array,
  file: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<CompositeRefusal | null> {
  const signature = compositeSignatureBytes(file);
  return signature == null ? "form" : checkComposite(publicKey, ctx, message, signature, subtle);
}

function attempt(check: () => boolean): boolean {
  try {
    return check() === true;
  } catch {
    return false;
  }
}

/**
 * Seconds since 1970 for a time written as a signing key's dates are: RFC
 * 3339, UTC, whole seconds, as 2026-12-06T00:00:00Z. Null for anything else, a
 * day that doesn't exist included.
 */
export function parseSigningTime(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(
    typeof text === "string" ? text : "",
  );
  if (match == null) {
    return null;
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  return daysFromCivil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Days since 1970-01-01 for a day of the proleptic Gregorian calendar. */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * ((month + 9) % 12) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** What a root signs for a signing key: its public key, a zero byte, its start, a zero byte, and its end. */
export function certificateMessage(key: Uint8Array, start: string, end: string): Uint8Array {
  const from = utf8(start);
  const to = utf8(end);
  const m = new Uint8Array(key.length + from.length + to.length + 2);
  m.set(key, 0);
  m.set(from, key.length + 1);
  m.set(to, key.length + 1 + from.length + 1);
  return m;
}

/**
 * Whether `signature` is `root`'s over the signing key `key` (its 2,689
 * bytes) and its dates, and `at` (seconds since 1970) is within them, start
 * and end included: null when it is, else why not. The signature is checked
 * before anything it signs is read.
 */
export async function checkCertificate(
  root: Uint8Array,
  key: Uint8Array,
  start: string,
  end: string,
  signature: Uint8Array,
  at: number,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<CertificateRefusal | null> {
  const refused = await checkComposite(
    root,
    SIGNATURE_CONTEXTS.signingKey,
    certificateMessage(key, start, end),
    signature,
    subtle,
  );
  if (refused != null) {
    return refused;
  }
  const from = parseSigningTime(start);
  const to = parseSigningTime(end);
  if (from == null || to == null || from > to) {
    return "dates";
  }
  if (at < from || at > to) {
    return "outside";
  }
  if (key.length !== COMPOSITE_PUBLIC_KEY_LENGTH || key[MLDSA_PUBLIC_KEY_LENGTH] !== 0x04) {
    return "key";
  }
  const { p384 } = await noble();
  try {
    p384.Point.fromBytes(key.subarray(MLDSA_PUBLIC_KEY_LENGTH)).assertValidity();
  } catch {
    return "key";
  }
  return null;
}
