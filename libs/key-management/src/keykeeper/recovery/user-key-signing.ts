// Keykeeper: the user key's signing key (DESIGN.md, "Getting back into a
// personal account", "What the server stores and answers", "The user key's
// signing key"). Every device that holds the user key derives the same ECDSA
// P-384 key from it, so the server keeps only the public key, and a device
// shows it holds the user key by signing a fresh challenge from the server
// with the hash of what it changes: registering the key itself ("register"),
// finishing a recovery ("finish"), or a new master password from a device
// that still unlocks ("without-current"). Nothing a device sends can be
// replayed or moved to other values, and no copy of the server's data can
// make a signature.
//
// Pinned by the meta repo's docs/vectors/recovery-code-v1.json, whose copy
// sits beside this file. Signatures use RFC 6979's nonces, as the vectors do,
// so the tests compare them byte for byte; the server only verifies. P-384 is
// noble's (@noble/curves, DESIGN.md, "Quantum-safe encryption", "Libraries");
// HKDF and SHA-256 are WebCrypto's.

import { concat, eachThenZero, fromB64Strict, own, sha256, toB64, utf8 } from "./bytes";

type NistCurves = typeof import("@noble/curves/nist.js");
type Curves = { p384: NistCurves["p384"]; p256: NistCurves["p256"] };
let loadedCurves: Promise<Curves> | undefined;

/**
 * noble's P-384 and P-256, loaded the first time they're used: noble's
 * packages are ESM only, so only what signs or checks a key loads them (in
 * jest too). Bundled with the rest ("eager"), never a chunk of its own, which
 * the extension's service worker couldn't load.
 */
function curves(): Promise<Curves> {
  loadedCurves ??= import(/* webpackMode: "eager" */ "@noble/curves/nist.js").then((nist) => ({
    p384: nist.p384,
    p256: nist.p256,
  }));
  return loadedCurves;
}

/** HKDF-SHA256's salt for the signing key; its info is the account's id. */
export const USER_KEY_SIGNING_SALT = "passbundle user key signing key v1";
/** What every message the signing key signs starts with (a different string from the salt). */
export const USER_KEY_PROOF_LABEL = "passbundle user key proof v1";
/** What the values' hash starts with. */
export const NEW_MASTER_PASSWORD_LABEL = "passbundle new master password v1";

/** What a signature is for. */
export type UserKeyProofPurpose = "register" | "finish" | "without-current";
const PURPOSES: readonly string[] = ["register", "finish", "without-current"];

const USER_KEY_BYTES = 64;
/** 64 bits more than P-384's order has (FIPS 186-5, A.2.1). */
const SEED_BYTES = 56;
const SCALAR_BYTES = 48;
/** Uncompressed: 0x04, then x and y. */
const SIGNING_PUBLIC_KEY_BYTES = 97;
const BIOMETRIC_PUBLIC_KEY_BYTES = 65;
/** r then s, 48 bytes each. */
const SIGNATURE_BYTES = 96;
const CHALLENGE_BYTES = 32;
const HASH_BYTES = 32;

/** The signing key: d, and the public key the server keeps. */
export type UserKeySigningKey = {
  /** d, 48 bytes, big-endian. Never leaves the device. */
  privateKey: Uint8Array<ArrayBuffer>;
  /** Uncompressed (0x04, x, y): 97 bytes. */
  publicKey: Uint8Array<ArrayBuffer>;
};

/** The 56 bytes of HKDF-SHA256(the user key, salt "passbundle user key signing key v1", info the account's id). */
export async function userKeySigningSeed(
  userKey: Uint8Array,
  userId: string,
): Promise<Uint8Array<ArrayBuffer>> {
  if (userKey.length !== USER_KEY_BYTES) {
    throw new Error(`A user key is ${USER_KEY_BYTES} bytes.`);
  }
  if (userId.length === 0) {
    throw new Error("The signing key needs the account's id.");
  }
  const subtle = globalThis.crypto.subtle;
  const ikm = await subtle.importKey("raw", own(userKey), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: utf8(USER_KEY_SIGNING_SALT), info: utf8(userId) },
      ikm,
      SEED_BYTES * 8,
    ),
  );
}

const hexOf = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The signing key from its 56-byte seed: d is the seed read big-endian, modulo
 * (n minus 1), plus 1, so no d is noticeably likelier than another.
 */
export async function userKeySigningKeyFromSeed(seed: Uint8Array): Promise<UserKeySigningKey> {
  if (seed.length !== SEED_BYTES) {
    throw new Error(`A signing key's seed is ${SEED_BYTES} bytes.`);
  }
  const { p384 } = await curves();
  const one = BigInt(1);
  const d = (BigInt(`0x${hexOf(seed)}`) % (p384.Point.Fn.ORDER - one)) + one;
  const dHex = d.toString(16).padStart(SCALAR_BYTES * 2, "0");
  const privateKey = new Uint8Array(SCALAR_BYTES);
  for (let i = 0; i < SCALAR_BYTES; i++) {
    privateKey[i] = parseInt(dHex.slice(2 * i, 2 * i + 2), 16);
  }
  return { privateKey, publicKey: own(p384.getPublicKey(privateKey, false)) };
}

/** The user key's signing key, for the account with this id. */
export async function userKeySigningKey(
  userKey: Uint8Array,
  userId: string,
): Promise<UserKeySigningKey> {
  return userKeySigningKeyFromSeed(await userKeySigningSeed(userKey, userId));
}

/** An account's KDF settings, as upstream's KdfConfig has them (memory in MiB). */
export type KdfSettings = {
  kdfType: number;
  iterations: number;
  memory?: number;
  parallelism?: number;
};

function whole(value: number | undefined, what: string): string {
  if (value == null || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`The KDF settings' ${what} isn't a whole number.`);
  }
  return String(value);
}

/**
 * The KDF settings as the values' hash takes them,
 * `type:iterations:memory:parallelism`, with memory and parallelism empty for
 * PBKDF2 (type 0).
 */
export function kdfSettingsText(kdf: KdfSettings): string {
  switch (kdf.kdfType) {
    case 0:
      return `0:${whole(kdf.iterations, "iterations")}::`;
    case 1:
      return `1:${whole(kdf.iterations, "iterations")}:${whole(kdf.memory, "memory")}:${whole(kdf.parallelism, "parallelism")}`;
    default:
      throw new Error(`KDF type ${kdf.kdfType} isn't one an account can have.`);
  }
}

/**
 * The new values a "finish" or "without-current" signature binds, each as
 * sent. What a request doesn't send is left out (or empty), and hashed as
 * empty.
 */
export type NewMasterPasswordValues = {
  /** The recovery request's id; empty for a reset from a device that still unlocks. */
  requestId: string;
  /** The new master password's hash. */
  masterPasswordHash: string;
  /** The user key under the new master key (a type 2 string). */
  key: string;
  /** The KDF settings, as kdfSettingsText gives them. */
  kdf: string;
  /** The new recovery code's proof hash, when the request sends one. */
  recoveryCodeProofHash?: string;
  /** The new recovery code's wrap, when the request sends one. */
  recoveryCodeWrap?: string;
  /** A helper's request: the helper's half's new wrap. */
  helperHalfWrap?: string;
  /** A helper's request: the new server's half. */
  serverHalf?: string;
  /** A helper's request: the new approval key. */
  approvalKey?: string;
  /** A helper's request: the new key wrap. */
  keyWrap?: string;
};

/**
 * The values' hash: SHA-256 of "passbundle new master password v1", then
 * each of these, each followed by a zero byte, empty where the request sends
 * none: the request's id, the new master password's hash, the user key under
 * the new master key, the KDF settings, the new recovery code's proof hash
 * and wrap, and for a helper's request the new halves (the helper's half's
 * wrap, the server's half, the approval key, and the key wrap).
 */
export async function newMasterPasswordValuesHash(
  values: NewMasterPasswordValues,
): Promise<Uint8Array<ArrayBuffer>> {
  return sha256(
    eachThenZero([
      NEW_MASTER_PASSWORD_LABEL,
      values.requestId,
      values.masterPasswordHash,
      values.key,
      values.kdf,
      values.recoveryCodeProofHash ?? "",
      values.recoveryCodeWrap ?? "",
      values.helperHalfWrap ?? "",
      values.serverHalf ?? "",
      values.approvalKey ?? "",
      values.keyWrap ?? "",
    ]),
  );
}

/** What a "register" signature binds: the SHA-256 of the public key it registers. */
export async function registerHash(publicKey: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (publicKey.length !== SIGNING_PUBLIC_KEY_BYTES) {
    throw new Error(`A signing public key is ${SIGNING_PUBLIC_KEY_BYTES} bytes.`);
  }
  return sha256(publicKey);
}

function checkProofInputs(
  purpose: string,
  userId: string,
  challenge: Uint8Array,
  hash: Uint8Array,
) {
  if (!PURPOSES.includes(purpose)) {
    throw new Error(`"${purpose}" isn't a purpose the signing key signs for.`);
  }
  if (userId.length === 0) {
    throw new Error("A signature names the account's id.");
  }
  if (challenge.length !== CHALLENGE_BYTES || hash.length !== HASH_BYTES) {
    throw new Error(`A challenge and a hash are ${CHALLENGE_BYTES} bytes each.`);
  }
}

/**
 * What the signing key signs: "passbundle user key proof v1", the purpose,
 * and the account's id, each followed by a zero byte, then the 32-byte
 * challenge and the 32-byte hash.
 */
export function userKeyProofMessage(
  purpose: UserKeyProofPurpose,
  userId: string,
  challenge: Uint8Array,
  hash: Uint8Array,
): Uint8Array<ArrayBuffer> {
  checkProofInputs(purpose, userId, challenge, hash);
  return concat(eachThenZero([USER_KEY_PROOF_LABEL, purpose, userId]), challenge, hash);
}

/**
 * The signature the server checks: ECDSA P-384 with SHA-384 over the message,
 * r then s (48 bytes each), in standard base64. RFC 6979's nonces, s as it
 * comes (not made low), as the vectors have them.
 */
export async function signUserKeyProof(
  privateKey: Uint8Array,
  purpose: UserKeyProofPurpose,
  userId: string,
  challenge: Uint8Array,
  hash: Uint8Array,
): Promise<string> {
  // noble refuses a d that isn't 48 bytes, or isn't from 1 to n - 1.
  const message = userKeyProofMessage(purpose, userId, challenge, hash);
  const { p384 } = await curves();
  return toB64(p384.sign(message, privateKey, { prehash: true, lowS: false, extraEntropy: false }));
}

/**
 * Whether a signature (standard base64, r then s) checks under a signing
 * public key (97 bytes, uncompressed) for this purpose, account, challenge,
 * and hash. Anything malformed doesn't.
 */
export async function userKeyProofChecks(
  publicKey: Uint8Array,
  purpose: UserKeyProofPurpose,
  userId: string,
  challenge: Uint8Array,
  hash: Uint8Array,
  signature: string,
): Promise<boolean> {
  const signatureBytes = fromB64Strict(signature);
  if (
    signatureBytes == null ||
    signatureBytes.length !== SIGNATURE_BYTES ||
    publicKey.length !== SIGNING_PUBLIC_KEY_BYTES
  ) {
    return false;
  }
  let message: Uint8Array;
  try {
    message = userKeyProofMessage(purpose, userId, challenge, hash);
  } catch {
    return false;
  }
  const { p384 } = await curves();
  try {
    return p384.verify(signatureBytes, message, publicKey, { prehash: true, lowS: false });
  } catch {
    return false;
  }
}

/**
 * A public key in the form the server takes: standard base64 of the point,
 * uncompressed (0x04, then x and y), on the curve and not the point at
 * infinity. Null for anything else: a byte short, compressed, off the curve,
 * all zeros, base64url.
 */
async function uncompressedPoint(
  curve: keyof Curves,
  length: number,
  value: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const point = fromB64Strict(value);
  if (point == null || point.length !== length || point[0] !== 0x04) {
    return null;
  }
  const loaded = await curves();
  try {
    // fromBytes checks the point is on the curve, in its group, and not zero.
    loaded[curve].Point.fromBytes(point);
  } catch {
    return null;
  }
  return point;
}

/** A signing public key (P-384, 97 bytes) in the form the server takes, or null. */
export function signingPublicKeyFrom(value: string): Promise<Uint8Array<ArrayBuffer> | null> {
  return uncompressedPoint("p384", SIGNING_PUBLIC_KEY_BYTES, value);
}

/** A biometric public key (P-256, 65 bytes) in the form the server takes, or null. */
export function biometricPublicKeyFrom(value: string): Promise<Uint8Array<ArrayBuffer> | null> {
  return uncompressedPoint("p256", BIOMETRIC_PUBLIC_KEY_BYTES, value);
}
