// Keykeeper: account recovery, quantum-safe (DESIGN.md in the meta repo,
// "Quantum-safe encryption", "Account recovery (piece 2)"). A member's user key
// goes to an organization's account recovery only as a quantum-safe wrap
// (purpose 2) to the organization's hybrid public key, bound to the
// organization's id and the member's user id; never to its RSA key, and
// nothing falls back to RSA (the server refuses RSA wraps). An admin's Recover
// account opens it with the organization's hybrid private form. Pinned by
// docs/vectors/recovery-at-unlock-v2.json (a copy is beside this file).
import {
  HybridKeyPair,
  HybridPurpose,
  HybridRefusal,
  checkHybridPublicKey,
  fromBase64Strict,
  hybridPublicKeyHash,
  wrapHybrid,
} from "./hybrid";

/** Where the organization's hybrid public key is, in the server's answers. */
export type KeykeeperOrganizationRecoveryKey = {
  /** The organization's hybrid public key (standard base64), as `GET /organizations/<id>/keys` serves it. */
  keykeeperKemPublicKey?: string | null;
};

/** The organization has no quantum-safe key to wrap a user key to: nothing is sent. */
export class KeykeeperNoOrganizationRecoveryKeyError extends Error {
  constructor() {
    super(
      "This organization has no quantum-safe key, so you can't be enrolled in its account recovery.",
    );
    this.name = "KeykeeperNoOrganizationRecoveryKeyError";
  }
}

/** Recover account found a key that doesn't open for this organization and member. */
export class KeykeeperRecoveryKeyRefusedError extends Error {
  constructor(readonly refusal?: HybridRefusal) {
    super(
      "This member's account recovery key doesn't open. It's damaged, or it was made for another organization or person, so their account can't be recovered with it.",
    );
    this.name = "KeykeeperRecoveryKeyRefusedError";
  }
}

/** A purpose 2 wrap's context: the organization's id, then the member's user id. */
export function recoveryContext(organizationId: string, userId: string): string[] {
  return [organizationId, userId];
}

/**
 * The organization's hybrid public key from the server's answer: only
 * `keykeeperKemPublicKey` (never `publicKey`, the RSA key), as strict standard
 * base64 of a hybrid key in the form this version knows. Throws without one.
 */
export function organizationRecoveryKey(
  keys: KeykeeperOrganizationRecoveryKey | null | undefined,
): Uint8Array<ArrayBuffer> {
  const text = keys?.keykeeperKemPublicKey;
  if (typeof text !== "string" || text === "") {
    throw new KeykeeperNoOrganizationRecoveryKeyError();
  }
  const key = fromBase64Strict(text);
  if (key == null) {
    throw new HybridRefusal("key");
  }
  checkHybridPublicKey(key);
  return key;
}

/** The 64 bytes of a user key, from upstream's SymmetricCryptoKey or as they are. */
function keyBytes(key: Uint8Array | { toEncoded(): Uint8Array }): Uint8Array {
  return key instanceof Uint8Array ? key : key.toEncoded();
}

/**
 * A member's user key wrapped to their organization's hybrid public key for
 * account recovery: a `pq1.` string for `resetPasswordKey`.
 */
export async function wrapUserKeyForRecovery(
  userKey: Uint8Array | { toEncoded(): Uint8Array },
  organizationId: string,
  userId: string,
  organizationPublicKey: Uint8Array,
): Promise<string> {
  if (organizationId == null || organizationId === "" || userId == null || userId === "") {
    throw new Error("Account recovery needs the organization's id and the member's.");
  }
  return wrapHybrid(
    organizationPublicKey,
    HybridPurpose.AccountRecovery,
    recoveryContext(organizationId, userId),
    keyBytes(userKey),
  );
}

/** The install command's pin of a hybrid public key: its SHA-256, base64url without padding. */
export async function recoveryPinOf(publicKey: Uint8Array): Promise<string> {
  const hash = await hybridPublicKeyHash(publicKey);
  let binary = "";
  for (let i = 0; i < hash.length; i++) {
    binary += String.fromCharCode(hash[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The organization's hybrid public key from the server's answer, only if it's
 * the one the install command pins (the extension's and our apps' rule,
 * DESIGN.md, "Enrolling at unlock", "Which key"): read from
 * `keykeeperKemPublicKey` alone, a hybrid key in the form this version knows,
 * whose pin is `pin`. Null otherwise. The bytes returned are the bytes checked.
 */
export async function pinnedRecoveryKey(
  keys: KeykeeperOrganizationRecoveryKey | null | undefined,
  pin: string | null | undefined,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (pin == null || pin === "") {
    return null;
  }
  let key: Uint8Array<ArrayBuffer>;
  try {
    key = organizationRecoveryKey(keys);
  } catch {
    return null;
  }
  return (await recoveryPinOf(key)) === pin ? key : null;
}

/**
 * Recover account: the member's user key (64 bytes) from their recovery key,
 * opened with the organization's hybrid key pair as purpose 2 for this
 * organization and this member, in DESIGN.md's order. Anything else, an RSA
 * wrap included, is refused.
 */
export async function openRecoveryKey(
  organizationPair: HybridKeyPair,
  resetPasswordKey: string,
  organizationId: string,
  userId: string,
): Promise<Uint8Array> {
  try {
    return await organizationPair.open(
      resetPasswordKey,
      HybridPurpose.AccountRecovery,
      recoveryContext(organizationId, userId),
    );
  } catch (e) {
    throw new KeykeeperRecoveryKeyRefusedError(e instanceof HybridRefusal ? e : undefined);
  }
}
