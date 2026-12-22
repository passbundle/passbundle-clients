// Keykeeper: the recovery code (DESIGN.md, "Getting back into a personal
// account", "The recovery code"), a second key to the vault on paper: 12
// words of EFF's long list (155 bits), made on the device from the OS's
// random source. HKDF-SHA256 of the words gives a proof, which the device
// sends to show it has the code and the server keeps only as its SHA-256,
// and a 64-byte wrap key, which never leaves the device and wraps the user
// key as a type 2 string the server keeps and can't open.
//
// Every step is pinned by the meta repo's docs/vectors/recovery-code-v1.json;
// its copy sits beside this file (recovery-code-v1.vectors.json, which tier 1
// compares with the meta repo's), and the tests check every value against it.
// HKDF, HMAC, AES-CBC, and SHA-256 are WebCrypto's.

import { EFFLongWordList } from "@bitwarden/common/platform/misc/wordlist";

import { concat, fromB64Strict, own, sameBytes, sha256, toB64, utf8 } from "./bytes";

/** How many words a recovery code has. */
export const RECOVERY_CODE_WORD_COUNT = 12;
/** EFF's long list has 7,776 words. */
const LIST_SIZE = 7776;
/**
 * The largest multiple of 7,776 below 65,536: a 2-byte value at or above it
 * is dropped, so every word is equally likely.
 */
export const RECOVERY_CODE_LIMIT = LIST_SIZE * 8;

/** HKDF-Extract's salt; the input is the code's text. */
export const RECOVERY_CODE_SALT = "passbundle recovery code v1";
/** HKDF-Expand's info for the proof. */
export const RECOVERY_PROOF_INFO = "proof";
/** HKDF-Expand's info for the wrap key. */
export const RECOVERY_WRAP_INFO = "wrap";

const PROOF_BYTES = 32;
/** The wrap key, as a type 2 key: the first 32 bytes encrypt, the last 32 authenticate. */
const WRAP_KEY_BYTES = 64;
/** The user key: 64 bytes, as a type 2 key. */
const USER_KEY_BYTES = 64;
const IV_BYTES = 16;
const MAC_BYTES = 32;
/** A 64-byte key under AES-256-CBC with PKCS #7 padding. */
const WRAP_CIPHERTEXT_BYTES = 80;

/** Random bytes, of the length asked. */
export type RandomBytes = (length: number) => Uint8Array;

/** The OS's random source, through WebCrypto. */
const osRandom: RandomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));

/**
 * A new code's 12 words. Each 2 bytes of the random source, read big-endian,
 * below 62,208 picks the word at the remainder by 7,776; a value at or above
 * it is dropped and the next 2 bytes are read.
 */
export function newRecoveryCodeWords(random: RandomBytes = osRandom): string[] {
  if (EFFLongWordList.length !== LIST_SIZE) {
    throw new Error(`EFF's long list has ${LIST_SIZE} words, not ${EFFLongWordList.length}.`);
  }
  const words: string[] = [];
  while (words.length < RECOVERY_CODE_WORD_COUNT) {
    const asked = 2 * (RECOVERY_CODE_WORD_COUNT - words.length);
    const bytes = random(asked);
    if (bytes.length !== asked) {
      throw new Error(`The random source gave ${bytes.length} bytes, not ${asked}.`);
    }
    for (let i = 0; i < bytes.length; i += 2) {
      const value = (bytes[i] << 8) | bytes[i + 1];
      if (value < RECOVERY_CODE_LIMIT) {
        words.push(EFFLongWordList[value % LIST_SIZE]);
      }
    }
  }
  return words;
}

/** Why a typed recovery code isn't taken; only the first problem is said. */
export type RecoveryCodeRefusal =
  /** A character outside ASCII: "That has a character a recovery code doesn't." */
  | { refusedAt: "character" }
  /** "That's a two-step recovery code. This field takes your 12-word recovery code." */
  | { refusedAt: "two-step code" }
  /** "Word 5 isn't one of the recovery code's words. Check it." (from 1) */
  | { refusedAt: "word"; position: number }
  /** "A recovery code has 12 words. That's 11." */
  | { refusedAt: "count"; count: number };

/** A typed recovery code read back: its text, or why it's refused. */
export type RecoveryCodeReading = { canonical: string } | RecoveryCodeRefusal;

let listWords: Set<string> | undefined;
const onTheList = (word: string) => (listWords ??= new Set(EFFLongWordList)).has(word);

/**
 * Whether typed text is a two-step recovery code: with every space, tab, line
 * feed, carriage return, and hyphen taken out, exactly 32 characters, each A
 * to Z, a to z, or 2 to 7.
 */
export function isTwoStepRecoveryCode(typed: string): boolean {
  return /^[A-Za-z2-7]{32}$/.test(typed.replace(/[ \t\n\r-]/g, ""));
}

/**
 * What a person typed, read back in this order: any character outside ASCII
 * is refused (a non-breaking space, an accented letter, a curly quote); a
 * two-step recovery code is recognized; letters A to Z are lowercased, and a
 * word is a run of a to z and hyphens (four of the list's words have a hyphen
 * of their own), every other ASCII character separating words (spaces, tabs,
 * line breaks, digits, punctuation, so the sheet's numbers can be typed too);
 * each word must be on the list, and there must be 12. The code's text is the
 * 12 words joined by single spaces. Nothing goes to the server until the
 * words check out.
 */
export function readRecoveryCode(typed: string): RecoveryCodeReading {
  for (let i = 0; i < typed.length; i++) {
    // Every UTF-16 unit of a character outside ASCII is above 0x7f.
    if (typed.charCodeAt(i) > 0x7f) {
      return { refusedAt: "character" };
    }
  }
  if (isTwoStepRecoveryCode(typed)) {
    return { refusedAt: "two-step code" };
  }
  const words = typed
    .toLowerCase()
    .split(/[^a-z-]+/)
    .filter((word) => word.length > 0);
  for (let i = 0; i < words.length; i++) {
    if (!onTheList(words[i])) {
      return { refusedAt: "word", position: i + 1 };
    }
  }
  if (words.length !== RECOVERY_CODE_WORD_COUNT) {
    return { refusedAt: "count", count: words.length };
  }
  return { canonical: words.join(" ") };
}

/** What a code's text derives to. */
export type RecoveryCodeSecrets = {
  /** What the device sends, in standard base64, to show it has the code: 32 bytes. */
  proof: Uint8Array<ArrayBuffer>;
  /** The key that wraps the user key: 32 bytes to encrypt, then 32 to authenticate. */
  wrapKey: Uint8Array<ArrayBuffer>;
};

/**
 * The proof and the wrap key from a code's text (as readRecoveryCode gives
 * it): prk = HKDF-Extract-SHA256(salt "passbundle recovery code v1", the
 * text); the proof is HKDF-Expand(prk, "proof", 32 bytes) and the wrap key
 * HKDF-Expand(prk, "wrap", 64 bytes), two independent outputs, so the server,
 * which learns the proof when the code is used, learns nothing of the wrap
 * key. Refuses text that isn't a code's.
 */
export async function recoveryCodeSecrets(canonical: string): Promise<RecoveryCodeSecrets> {
  const reading = readRecoveryCode(canonical);
  if (!("canonical" in reading) || reading.canonical !== canonical) {
    throw new Error("That isn't a recovery code's text.");
  }
  const subtle = globalThis.crypto.subtle;
  const ikm = await subtle.importKey("raw", utf8(canonical), "HKDF", false, ["deriveBits"]);
  const expand = async (info: string, length: number) =>
    new Uint8Array(
      await subtle.deriveBits(
        { name: "HKDF", hash: "SHA-256", salt: utf8(RECOVERY_CODE_SALT), info: utf8(info) },
        ikm,
        length * 8,
      ),
    );
  return {
    proof: await expand(RECOVERY_PROOF_INFO, PROOF_BYTES),
    wrapKey: await expand(RECOVERY_WRAP_INFO, WRAP_KEY_BYTES),
  };
}

/** The proof as the device sends it (`keykeeperRecoveryProof`): standard base64 of 32 bytes. */
export async function recoveryProof(canonical: string): Promise<string> {
  return toB64((await recoveryCodeSecrets(canonical)).proof);
}

/** What the server keeps of a proof: its SHA-256, in standard base64. */
export async function recoveryProofHash(proof: Uint8Array): Promise<string> {
  if (proof.length !== PROOF_BYTES) {
    throw new Error(`A recovery code's proof is ${PROOF_BYTES} bytes.`);
  }
  return toB64(await sha256(proof));
}

/** Whether a proof has the form the server takes: standard base64 of 32 bytes. */
export function isRecoveryProofForm(proof: string): boolean {
  return fromB64Strict(proof)?.length === PROOF_BYTES;
}

type WrapParts = {
  iv: Uint8Array<ArrayBuffer>;
  data: Uint8Array<ArrayBuffer>;
  mac: Uint8Array<ArrayBuffer>;
};

/**
 * A wrap's parts, when it has the form the server takes: `2.<iv>|<data>|<mac>`,
 * each standard base64, a 16-byte IV, the 80-byte ciphertext of a 64-byte key,
 * and a 32-byte MAC.
 */
function wrapParts(wrap: string): WrapParts | null {
  const match = /^2\.([^|]*)\|([^|]*)\|([^|]*)$/.exec(wrap);
  if (match == null) {
    return null;
  }
  const iv = fromB64Strict(match[1]);
  const data = fromB64Strict(match[2]);
  const mac = fromB64Strict(match[3]);
  if (
    iv == null ||
    data == null ||
    mac == null ||
    iv.length !== IV_BYTES ||
    data.length !== WRAP_CIPHERTEXT_BYTES ||
    mac.length !== MAC_BYTES
  ) {
    return null;
  }
  return { iv, data, mac };
}

/** Whether a wrap has the form the server takes (see wrapParts). */
export function isRecoveryWrapForm(wrap: string): boolean {
  return wrapParts(wrap) != null;
}

async function macKey(wrapKey: Uint8Array, use: "sign" | "verify"): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "raw",
    own(wrapKey.subarray(32)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [use],
  );
}

async function cbcKey(wrapKey: Uint8Array, use: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "raw",
    own(wrapKey.subarray(0, 32)),
    { name: "AES-CBC" },
    false,
    [use],
  );
}

/**
 * The user key (64 bytes) under the wrap key as a type 2 string: AES-256-CBC
 * with the wrap key's first 32 bytes and a random IV, then HMAC-SHA256 with
 * its last 32 over the IV and the ciphertext. Only tests pass an IV.
 */
export async function wrapUserKey(
  userKey: Uint8Array,
  wrapKey: Uint8Array,
  iv: Uint8Array = osRandom(IV_BYTES),
): Promise<string> {
  if (userKey.length !== USER_KEY_BYTES || wrapKey.length !== WRAP_KEY_BYTES) {
    throw new Error(`The user key and the wrap key are ${USER_KEY_BYTES} bytes each.`);
  }
  // WebCrypto refuses an IV that isn't 16 bytes.
  const subtle = globalThis.crypto.subtle;
  const data = new Uint8Array(
    await subtle.encrypt(
      { name: "AES-CBC", iv: own(iv) },
      await cbcKey(wrapKey, "encrypt"),
      own(userKey),
    ),
  );
  const mac = new Uint8Array(
    await subtle.sign("HMAC", await macKey(wrapKey, "sign"), concat(iv, data)),
  );
  return `2.${toB64(iv)}|${toB64(data)}|${toB64(mac)}`;
}

/** A wrap opened: the user key, or where it was refused. */
export type RecoveryWrapOpening =
  | { userKey: Uint8Array<ArrayBuffer> }
  /**
   * "form": not a wrap's form; "mac": its MAC doesn't check out under this key
   * (another code's, or a changed wrap), checked before anything is decrypted;
   * "key": it opened, but not to a 64-byte key.
   */
  | { refusedAt: "form" | "mac" | "key" };

/** Opens a wrap with the wrap key: its form, then its MAC, then the key inside. */
export async function openRecoveryWrap(
  wrap: string,
  wrapKey: Uint8Array,
): Promise<RecoveryWrapOpening> {
  if (wrapKey.length !== WRAP_KEY_BYTES) {
    throw new Error(`A wrap key is ${WRAP_KEY_BYTES} bytes.`);
  }
  const parts = wrapParts(wrap);
  if (parts == null) {
    return { refusedAt: "form" };
  }
  const subtle = globalThis.crypto.subtle;
  const macChecks = await subtle.verify(
    "HMAC",
    await macKey(wrapKey, "verify"),
    parts.mac,
    concat(parts.iv, parts.data),
  );
  if (!macChecks) {
    return { refusedAt: "mac" };
  }
  let userKey: Uint8Array<ArrayBuffer>;
  try {
    userKey = new Uint8Array(
      await subtle.decrypt(
        { name: "AES-CBC", iv: parts.iv },
        await cbcKey(wrapKey, "decrypt"),
        parts.data,
      ),
    );
  } catch {
    return { refusedAt: "key" };
  }
  if (userKey.length !== USER_KEY_BYTES) {
    return { refusedAt: "key" };
  }
  return { userKey };
}

/** The device's own check of a new code failed: nothing may be sent or shown. */
export class RecoveryCodeCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryCodeCheckError";
  }
}

/** A new recovery code: the words for the sheet, and what the server keeps. */
export type NewRecoveryCode = {
  /** The 12 words, in order, for the sheet. */
  words: string[];
  /** The code's text: the words joined by single spaces. */
  code: string;
  /** The proof's SHA-256, in standard base64. */
  proofHash: string;
  /** The user key under the code's wrap key: a type 2 string. */
  wrap: string;
};

/**
 * A new recovery code for a user key (64 bytes), checked by the device before
 * anything is sent: it reads its own code back as typing would, makes the
 * proof and the wrap key from that text, opens its own wrap, and checks the
 * user key comes out. Only then does it give the proof's hash and the wrap,
 * so a sheet that doesn't match what the server keeps can't happen without
 * the device saying so (RecoveryCodeCheckError). wrapUserKey refuses a user
 * key that isn't 64 bytes. Only tests pass a random source.
 */
export async function makeRecoveryCode(
  userKey: Uint8Array,
  random: RandomBytes = osRandom,
): Promise<NewRecoveryCode> {
  const words = newRecoveryCodeWords(random);
  const code = words.join(" ");
  const readBack = readRecoveryCode(code);
  if (!("canonical" in readBack) || readBack.canonical !== code) {
    throw new RecoveryCodeCheckError("The new recovery code doesn't read back as itself.");
  }
  const wrap = await wrapUserKey(
    userKey,
    (await recoveryCodeSecrets(code)).wrapKey,
    random(IV_BYTES),
  );

  const typed = await recoveryCodeSecrets(readBack.canonical);
  const opened = await openRecoveryWrap(wrap, typed.wrapKey);
  if (!("userKey" in opened) || !sameBytes(opened.userKey, userKey)) {
    throw new RecoveryCodeCheckError("The new recovery code doesn't open its own wrap.");
  }
  return { words, code, proofHash: await recoveryProofHash(typed.proof), wrap };
}
