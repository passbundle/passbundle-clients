// Keykeeper: the hybrid wrap (DESIGN.md in the meta repo, "Quantum-safe
// encryption": "Key wrapping: one hybrid, in HPKE", "Keys", "Formats", and
// "The web vault, the extension, and the tool"). Every key one person or
// device shares with another is wrapped with MLKEM1024-P384 (HPKE KEM 0x0051)
// in HPKE's base mode (RFC 9180), with HKDF-SHA384 and AES-256-GCM, so it
// stays safe while either ML-KEM-1024 or P-384 holds.
//
// The KEM is noble's `ml_kem1024_p384` (draft-irtf-cfrg-concrete-hybrid-kems-04
// over draft-irtf-cfrg-hybrid-kems-12's CG framework); HPKE's key schedule
// (HKDF-SHA384, from WebCrypto's HMAC) and its AEAD (WebCrypto's AES-GCM) are
// here. The same formats as the core's src/hybrid.rs (passbundle-apps), pinned
// by docs/vectors/hybrid-wrap-v1.json and the official vectors it's made from
// (copies beside this file), and checked against Go's own HPKE in Tier 1.
//
// The formats, all integers big-endian:
// - A hybrid public key, 1,668 bytes: format 1, the KEM id (2 bytes), then
//   ML-KEM-1024's public key (1,568 bytes) and the P-384 point, uncompressed
//   (97 bytes).
// - Its private form, 35 bytes, kept as a type 2 string under the account's
//   user key or the organization's key: format 1, the KEM id, the 32-byte seed.
// - A wrap, `pq1.` and the standard base64 of 1,785 bytes: format 1, the KEM,
//   KDF, and AEAD ids, the purpose (1 byte), the SHA-256 of the recipient's
//   public key (32 bytes), HPKE's `enc` (1,665 bytes), and HPKE's ciphertext
//   (the 64-byte key and the 16-byte tag). `info` is `passbundle wrap v1`, a
//   zero byte, and the purpose's name; `aad` is the 40 header bytes, a zero
//   byte, and the context's fields joined with zero bytes.
import { EFFLongWordList } from "@bitwarden/common/platform/misc/wordlist";

type HybridKem = (typeof import("@noble/post-quantum/hybrid.js"))["ml_kem1024_p384"];
let loadedKem: Promise<HybridKem> | undefined;

/**
 * noble's MLKEM1024-P384, loaded the first time it's used: noble's packages are
 * ESM only, so only what actually wraps or opens a key loads them (in jest
 * too). Bundled with the rest ("eager"), never a chunk of its own, which the
 * extension's service worker couldn't load.
 */
function kem(): Promise<HybridKem> {
  loadedKem ??= import(/* webpackMode: "eager" */ "@noble/post-quantum/hybrid.js").then(
    (noble) => noble.ml_kem1024_p384,
  );
  return loadedKem;
}

/** What every wrap starts with. Upstream's encrypted strings start with a number and a dot. */
export const HYBRID_PREFIX = "pq1.";
export const HYBRID_FORMAT = 1;
/** MLKEM1024-P384 (draft-ietf-hpke-pq-05). */
export const HYBRID_KEM_ID = 0x0051;
/** HKDF-SHA384. */
export const HYBRID_KDF_ID = 0x0002;
/** AES-256-GCM. */
export const HYBRID_AEAD_ID = 0x0002;
export const HYBRID_PUBLIC_KEY_LENGTH = 1668;
export const HYBRID_PRIVATE_FORM_LENGTH = 35;
export const HYBRID_WRAP_LENGTH = 1785;
/** An account's or organization's fingerprint phrase (DESIGN.md, Q8): about 103 bits. */
export const HYBRID_PHRASE_WORDS = 8;

const HEADER_LENGTH = 40;
const ML_KEM_CIPHERTEXT_LENGTH = 1568;
const ENC_LENGTH = 1665;
const SEED_LENGTH = 32;
/**
 * How many new seeds `HybridKeyPair.generate` tries. One whose P-384 scalar is
 * rejected comes about once in 2^190, so a second refusal in a row means the
 * KEM itself fails (as it did in the web vault when its build gave noble the
 * wrong @noble/hashes), and making a key must fail, never try forever.
 */
export const HYBRID_GENERATE_ATTEMPTS = 3;

/** What a wrap is for, which its header names and its `info` binds. */
export const HybridPurpose = Object.freeze({
  /** An organization's key, for a member. Context: the organization's id, the member's user id. */
  OrganizationKey: 1,
  /** A member's user key, for the organization. Context: the organization's id, the member's user id. */
  AccountRecovery: 2,
  /** The grantor's user key, for a legacy contact. Context: the emergency access id, the grantor's user id, the contact's user id. */
  LegacyContact: 3,
  /** The user key, for a device asking to sign in. Context: the request's id, the account's email in lower case. */
  SignInApproval: 4,
  /** A session key, for the desktop agent. Context: the user id. */
  AgentSession: 5,
  /** The user key, for a trusted device. Context: the user id, the device's identifier. */
  TrustedDevice: 6,
} as const);
export type HybridPurpose = (typeof HybridPurpose)[keyof typeof HybridPurpose];

const PURPOSE_NAMES: Record<HybridPurpose, string> = {
  [HybridPurpose.OrganizationKey]: "organization key",
  [HybridPurpose.AccountRecovery]: "account recovery",
  [HybridPurpose.LegacyContact]: "legacy contact",
  [HybridPurpose.SignInApproval]: "sign-in approval",
  [HybridPurpose.AgentSession]: "agent session",
  [HybridPurpose.TrustedDevice]: "trusted device",
};

/**
 * Where opening refused a wrap, in the order it checks (DESIGN.md, "Formats"),
 * or "key" for a key that isn't one. With at least 7 bytes, the format and the
 * suite are read before the length, so one this version doesn't know is "made
 * by a newer app" whatever its length. Everything but "open" is checked before
 * decapsulating.
 */
export type HybridRefusalStage =
  "prefix" | "base64" | "format" | "suite" | "length" | "purpose" | "recipient" | "open" | "key";

/**
 * A wrap or key refused: made by a newer app (a format or suite this version
 * doesn't know), or damaged (everything else). Never a guess.
 */
export class HybridRefusal extends Error {
  constructor(
    readonly stage: HybridRefusalStage,
    readonly newer = stage === "format" || stage === "suite",
  ) {
    super(
      newer
        ? "This was made by a newer PassBundle app. Update this one."
        : "A shared key is damaged and can't be opened.",
    );
    this.name = "HybridRefusal";
  }
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Standard base64 with padding and nothing else: no spaces, no line breaks, no base64url. */
export function fromBase64Strict(text: string): Uint8Array<ArrayBuffer> | null {
  if (text.length % 4 !== 0 || !BASE64.test(text)) {
    return null;
  }
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return toBase64(bytes) === text ? bytes : null;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const utf8 = (text: string) => copy(new TextEncoder().encode(text));
const u16 = (n: number) => new Uint8Array([n >> 8, n & 0xff]);
const readU16 = (bytes: Uint8Array, at: number) => (bytes[at] << 8) | bytes[at + 1];

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function subtle(): SubtleCrypto {
  return globalThis.crypto.subtle;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

async function sha256(data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().digest("SHA-256", copy(data)));
}

/** The SHA-256 of a hybrid public key (all 1,668 bytes), as a wrap's header names it. */
export function hybridPublicKeyHash(publicKey: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return sha256(publicKey);
}

// HPKE (RFC 9180), base mode, for this suite: suite_id, LabeledExtract and
// LabeledExpand over HKDF-SHA384, from WebCrypto's HMAC-SHA384 (WebCrypto's
// HKDF always extracts first, and HPKE needs the two steps apart).
const SUITE_ID = concat(utf8("HPKE"), u16(HYBRID_KEM_ID), u16(HYBRID_KDF_ID), u16(HYBRID_AEAD_ID));
const HPKE_V1 = utf8("HPKE-v1");

async function hmac(hash: "SHA-256" | "SHA-384", key: Uint8Array, data: Uint8Array) {
  const imported = await subtle().importKey("raw", copy(key), { name: "HMAC", hash }, false, [
    "sign",
  ]);
  return new Uint8Array(await subtle().sign("HMAC", imported, copy(data)));
}

/** HKDF-Extract-SHA384; an empty salt is HashLen zeros (RFC 5869), which WebCrypto needs spelled out. */
function extract(salt: Uint8Array, ikm: Uint8Array) {
  return hmac("SHA-384", salt.length > 0 ? salt : new Uint8Array(48), ikm);
}

/** HKDF-Expand (RFC 5869, 2.3). */
async function expand(
  hash: "SHA-256" | "SHA-384",
  prk: Uint8Array,
  info: Uint8Array,
  length: number,
) {
  const out = new Uint8Array(length);
  let t = new Uint8Array(0);
  for (let i = 1, at = 0; at < length; i++) {
    t = await hmac(hash, prk, concat(t, info, new Uint8Array([i])));
    out.set(t.subarray(0, Math.min(t.length, length - at)), at);
    at += t.length;
  }
  return out;
}

function labeledExtract(salt: Uint8Array, label: string, ikm: Uint8Array) {
  return extract(salt, concat(HPKE_V1, SUITE_ID, utf8(label), ikm));
}

function labeledExpand(prk: Uint8Array, label: string, info: Uint8Array, length: number) {
  return expand("SHA-384", prk, concat(u16(length), HPKE_V1, SUITE_ID, utf8(label), info), length);
}

/** The key schedule's context and secret (base mode, no PSK). */
export async function hpkeScheduleSecret(sharedSecret: Uint8Array, info: Uint8Array) {
  const context = concat(
    new Uint8Array([0]),
    await labeledExtract(new Uint8Array(0), "psk_id_hash", new Uint8Array(0)),
    await labeledExtract(new Uint8Array(0), "info_hash", info),
  );
  const secret = await labeledExtract(sharedSecret, "secret", new Uint8Array(0));
  return { context, secret };
}

/** RFC 9180's key schedule, base mode: the AEAD key, the base nonce, and the exporter secret. */
export async function hpkeKeySchedule(sharedSecret: Uint8Array, info: Uint8Array) {
  const { context, secret } = await hpkeScheduleSecret(sharedSecret, info);
  return {
    key: await labeledExpand(secret, "key", context, 32),
    baseNonce: await labeledExpand(secret, "base_nonce", context, 12),
    exporterSecret: await labeledExpand(secret, "exp", context, 48),
  };
}

/** HPKE's Export: LabeledExpand(exporter_secret, "sec", context, L). */
export function hpkeExport(
  exporterSecret: Uint8Array,
  exporterContext: Uint8Array,
  length: number,
) {
  return labeledExpand(exporterSecret, "sec", exporterContext, length);
}

async function aesGcm(
  direction: "encrypt" | "decrypt",
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await subtle().importKey("raw", copy(key), { name: "AES-GCM" }, false, [
    direction,
  ]);
  const params = { name: "AES-GCM", iv: copy(nonce), additionalData: copy(aad), tagLength: 128 };
  const out =
    direction === "encrypt"
      ? await subtle().encrypt(params, imported, copy(data))
      : await subtle().decrypt(params, imported, copy(data));
  return new Uint8Array(out);
}

/** AES-256-GCM with a nonce, for HPKE's encryptions (and the official vectors' tests). */
export function hpkeSeal(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
) {
  return aesGcm("encrypt", key, nonce, aad, plaintext);
}

/** `passbundle wrap v1`, a zero byte, and the purpose's name. */
export function hybridInfo(purpose: HybridPurpose): Uint8Array<ArrayBuffer> {
  return concat(utf8("passbundle wrap v1"), new Uint8Array([0]), utf8(PURPOSE_NAMES[purpose]));
}

/** The 40 header bytes, a zero byte, and the context's fields joined with zero bytes. */
export function hybridAad(header: Uint8Array, context: string[]): Uint8Array<ArrayBuffer> {
  return concat(header, new Uint8Array([0]), utf8(context.join("\u0000")));
}

/** The name the purpose has in `info`. */
export function hybridPurposeName(purpose: HybridPurpose): string {
  return PURPOSE_NAMES[purpose];
}

/** ML-KEM's modulus, q. */
const ML_KEM_Q = 3329;
/** ML-KEM-1024's encoded vector t (k = 4 polynomials of 256 12-bit coefficients); rho follows. */
const ML_KEM_T_LENGTH = 1536;
/** P-384 (FIPS 186-5, SEC 2): the field's prime and the curve's b; a is -3. */
const P384_P = BigInt(
  "0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff",
);
const P384_B = BigInt(
  "0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef",
);

/** FIPS 203's modulus check (7.2): every coefficient of ML-KEM-1024's t is below q. */
function mlKemCoefficientsBelowQ(encapsulationKey: Uint8Array): boolean {
  for (let i = 0; i < ML_KEM_T_LENGTH; i += 3) {
    const b0 = encapsulationKey[i];
    const b1 = encapsulationKey[i + 1];
    const b2 = encapsulationKey[i + 2];
    if ((b0 | ((b1 & 0x0f) << 8)) >= ML_KEM_Q || ((b1 >> 4) | (b2 << 4)) >= ML_KEM_Q) {
      return false;
    }
  }
  return true;
}

function bigIntOf(bytes: Uint8Array): bigint {
  let n = BigInt(0);
  for (const b of bytes) {
    n = (n << BigInt(8)) | BigInt(b);
  }
  return n;
}

/** An uncompressed P-384 point (97 bytes) whose coordinates are in the field and on the curve. */
function onP384(point: Uint8Array): boolean {
  if (point.length !== 97 || point[0] !== 0x04) {
    return false;
  }
  const x = bigIntOf(point.subarray(1, 49));
  const y = bigIntOf(point.subarray(49, 97));
  if (x >= P384_P || y >= P384_P) {
    return false;
  }
  const right = ((((x * x - BigInt(3)) * x + P384_B) % P384_P) + P384_P) % P384_P;
  return (y * y) % P384_P === right;
}

/**
 * Checks a hybrid public key's form (1,668 bytes, format 1, MLKEM1024-P384), and
 * that both halves are keys, as the core and Go check them: ML-KEM-1024's
 * modulus check (every coefficient below q) and a P-384 point on the curve. A
 * format or KEM this version doesn't know was made by a newer app.
 */
export function checkHybridPublicKey(publicKey: Uint8Array): void {
  if (
    publicKey.length >= 3 &&
    (publicKey[0] !== HYBRID_FORMAT || readU16(publicKey, 1) !== HYBRID_KEM_ID)
  ) {
    throw new HybridRefusal("key", true);
  }
  if (
    publicKey.length !== HYBRID_PUBLIC_KEY_LENGTH ||
    !mlKemCoefficientsBelowQ(publicKey.subarray(3, 3 + 1568)) ||
    !onP384(publicKey.subarray(3 + 1568))
  ) {
    throw new HybridRefusal("key");
  }
}

/** A hybrid public key from its standard base64, as the server sends it. */
export function hybridPublicKeyFromBase64(text: string): Uint8Array<ArrayBuffer> {
  const key = fromBase64Strict(text ?? "");
  if (key == null) {
    throw new HybridRefusal("key");
  }
  checkHybridPublicKey(key);
  return key;
}

/**
 * The KEM's Encap with the given randomness (draft-irtf-cfrg-hybrid-kems-12,
 * Appendix A): 32 bytes for ML-KEM, then 48 for P-384's ephemeral scalar. The
 * apps pass the OS's random bytes; the tests pass the official vectors'.
 */
export async function hybridEncapsulate(kemPublicKey: Uint8Array, randomness: Uint8Array) {
  if (randomness.length !== 80) {
    throw new Error("Encapsulating takes 80 random bytes.");
  }
  const hybridKem = await kem();
  try {
    const { sharedSecret, cipherText } = hybridKem.encapsulate(
      copy(kemPublicKey),
      copy(randomness),
    );
    return { sharedSecret: copy(sharedSecret), enc: copy(cipherText) };
  } catch {
    throw new HybridRefusal("key");
  }
}

/**
 * Wraps a 64-byte key to a recipient's hybrid public key, for one purpose and
 * the context of where it will be found: `pq1.` and 2,380 base64 characters.
 * `randomness` is for the tests; the apps leave it out.
 */
export async function wrapHybrid(
  recipientPublicKey: Uint8Array,
  purpose: HybridPurpose,
  context: string[],
  key: Uint8Array,
  randomness: Uint8Array = randomBytes(80),
): Promise<string> {
  if (key.length !== 64) {
    throw new Error("A wrap holds a 64-byte key.");
  }
  checkHybridPublicKey(recipientPublicKey);
  const { sharedSecret, enc } = await hybridEncapsulate(recipientPublicKey.subarray(3), randomness);
  const header = concat(
    new Uint8Array([HYBRID_FORMAT]),
    u16(HYBRID_KEM_ID),
    u16(HYBRID_KDF_ID),
    u16(HYBRID_AEAD_ID),
    new Uint8Array([purpose]),
    await sha256(recipientPublicKey),
  );
  const { key: aesKey, baseNonce } = await hpkeKeySchedule(sharedSecret, hybridInfo(purpose));
  const sealed = await hpkeSeal(aesKey, baseNonce, hybridAad(header, context), key);
  const raw = concat(header, enc, sealed);
  if (raw.length !== HYBRID_WRAP_LENGTH) {
    throw new Error("A wrap is 1,785 bytes.");
  }
  return HYBRID_PREFIX + toBase64(raw);
}

/**
 * Upstream's fingerprint phrase (KeyService.getFingerprint) over a hybrid public
 * key's 1,668 bytes: SHA-256 of the key, HKDF-Expand-SHA256 under the material
 * (the account's or organization's id) to 32 bytes, read as one big-endian
 * number, written in base 7,776 from its lowest digit up, one word of EFF's
 * long list per digit: 8 words (DESIGN.md, Q8).
 */
export async function hybridFingerprintPhrase(
  material: string,
  publicKey: Uint8Array,
  words = HYBRID_PHRASE_WORDS,
): Promise<string[]> {
  const number = await expand("SHA-256", await sha256(publicKey), utf8(material), 32);
  const base = EFFLongWordList.length;
  const phrase: string[] = [];
  for (let w = 0; w < words; w++) {
    // Divide the big-endian number by the base in place; the remainder is the next word.
    let remainder = 0;
    for (let i = 0; i < number.length; i++) {
      const value = remainder * 256 + number[i];
      number[i] = Math.floor(value / base);
      remainder = value % base;
    }
    phrase.push(EFFLongWordList[remainder]);
  }
  return phrase;
}

/**
 * A hybrid key pair, from its 32-byte seed: an account's, an organization's, or
 * one made for a single request. It never signs, and its P-384 half never does
 * ECDH outside the KEM.
 */
export class HybridKeyPair {
  private constructor(
    private readonly seed: Uint8Array<ArrayBuffer>,
    /** The public key, all 1,668 bytes. */
    readonly publicKey: Uint8Array<ArrayBuffer>,
  ) {}

  /**
   * A new key pair from a seed from the OS's random source. A seed whose P-384
   * scalar is rejected (about 2^-190) is replaced, up to
   * HYBRID_GENERATE_ATTEMPTS seeds in all; past that the KEM itself is failing,
   * and this throws rather than tying up the app.
   */
  static async generate(): Promise<HybridKeyPair> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await HybridKeyPair.fromSeed(randomBytes(SEED_LENGTH));
      } catch (e) {
        if (!(e instanceof HybridRefusal)) {
          throw e;
        }
        if (attempt >= HYBRID_GENERATE_ATTEMPTS) {
          throw new Error(
            `No quantum-safe key pair could be made: the KEM refused ${attempt} new seeds in a row.`,
          );
        }
      }
    }
  }

  /** The key pair a seed makes (the KEM's DeriveKeyPair). */
  static async fromSeed(seed: Uint8Array): Promise<HybridKeyPair> {
    if (seed.length !== SEED_LENGTH) {
      throw new HybridRefusal("key");
    }
    const hybridKem = await kem();
    let kemPublicKey: Uint8Array;
    try {
      kemPublicKey = hybridKem.keygen(copy(seed)).publicKey;
    } catch {
      throw new HybridRefusal("key");
    }
    const publicKey = concat(new Uint8Array([HYBRID_FORMAT]), u16(HYBRID_KEM_ID), kemPublicKey);
    return new HybridKeyPair(copy(seed), publicKey);
  }

  /** The key pair a private form names. A format or KEM this version doesn't know was made by a newer app. */
  static async fromPrivateForm(form: Uint8Array): Promise<HybridKeyPair> {
    if (form.length < 3) {
      throw new HybridRefusal("key");
    }
    if (form[0] !== HYBRID_FORMAT || readU16(form, 1) !== HYBRID_KEM_ID) {
      throw new HybridRefusal("key", true);
    }
    if (form.length !== HYBRID_PRIVATE_FORM_LENGTH) {
      throw new HybridRefusal("key");
    }
    return HybridKeyPair.fromSeed(form.subarray(3));
  }

  /** The private form: format 1, the KEM id, the seed. Kept only as a type 2 string. */
  privateForm(): Uint8Array<ArrayBuffer> {
    return concat(new Uint8Array([HYBRID_FORMAT]), u16(HYBRID_KEM_ID), this.seed);
  }

  /** The public key in standard base64, as the server keeps it (2,224 characters). */
  publicKeyBase64(): string {
    return toBase64(this.publicKey);
  }

  /** The upstream fingerprint phrase over this public key, 8 words. */
  fingerprintPhrase(material: string): Promise<string[]> {
    return hybridFingerprintPhrase(material, this.publicKey);
  }

  /** The KEM's Decap. */
  async decapsulate(enc: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
    if (enc.length !== ENC_LENGTH || enc[ML_KEM_CIPHERTEXT_LENGTH] !== 0x04) {
      throw new HybridRefusal("open");
    }
    const hybridKem = await kem();
    try {
      return copy(hybridKem.decapsulate(copy(enc), copy(this.seed)));
    } catch {
      throw new HybridRefusal("open");
    }
  }

  /**
   * Opens a wrap found where `purpose` is expected, for this key, with the
   * context of where it was found. Anything else is refused before
   * decapsulating, in DESIGN.md's order: not `pq1.`, not base64, then with at
   * least 7 bytes not format 1 or not this suite (whatever the length), then
   * not 1,785 bytes, not the purpose expected, not the SHA-256 of this key.
   * Then HPKE opens it with the same `info` and `aad`, and the result is 64
   * bytes.
   */
  async open(wrap: string, purpose: HybridPurpose, context: string[]): Promise<Uint8Array> {
    if (typeof wrap !== "string" || !wrap.startsWith(HYBRID_PREFIX)) {
      throw new HybridRefusal("prefix");
    }
    const raw = fromBase64Strict(wrap.slice(HYBRID_PREFIX.length));
    if (raw == null) {
      throw new HybridRefusal("base64");
    }
    // The format and the suite first, whatever the length, so a newer app's
    // wrap is told apart from a damaged one.
    if (raw.length < 7) {
      throw new HybridRefusal("length");
    }
    if (raw[0] !== HYBRID_FORMAT) {
      throw new HybridRefusal("format");
    }
    if (
      readU16(raw, 1) !== HYBRID_KEM_ID ||
      readU16(raw, 3) !== HYBRID_KDF_ID ||
      readU16(raw, 5) !== HYBRID_AEAD_ID
    ) {
      throw new HybridRefusal("suite");
    }
    if (raw.length !== HYBRID_WRAP_LENGTH) {
      throw new HybridRefusal("length");
    }
    if (raw[7] !== purpose) {
      throw new HybridRefusal("purpose");
    }
    if (!equalBytes(raw.subarray(8, HEADER_LENGTH), await sha256(this.publicKey))) {
      throw new HybridRefusal("recipient");
    }
    const shared = await this.decapsulate(raw.subarray(HEADER_LENGTH, HEADER_LENGTH + ENC_LENGTH));
    const { key, baseNonce } = await hpkeKeySchedule(shared, hybridInfo(purpose));
    let opened: Uint8Array;
    try {
      opened = await aesGcm(
        "decrypt",
        key,
        baseNonce,
        hybridAad(raw.subarray(0, HEADER_LENGTH), context),
        raw.subarray(HEADER_LENGTH + ENC_LENGTH),
      );
    } catch {
      throw new HybridRefusal("open");
    }
    if (opened.length !== 64) {
      throw new HybridRefusal("open");
    }
    return opened;
  }
}
