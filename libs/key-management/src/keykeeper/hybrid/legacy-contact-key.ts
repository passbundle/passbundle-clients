// Keykeeper: a legacy contact's key (DESIGN.md in the meta repo, "Legacy
// contacts", "On the hybrid wrap"): the grantor's user key, wrapped to the
// contact's account hybrid public key with purpose 3, bound to the emergency
// access entry's id, the grantor's user id, and the contact's user id. The
// grantor's web vault wraps it when it confirms a contact and again at a key
// change; the contact's web vault opens it for View and Takeover. There's no
// RSA fallback: the server refuses RSA wraps, and a contact whose account has
// no hybrid key can't be confirmed. Pinned by docs/vectors/legacy-contacts-v1.json
// (a copy is beside this file).
import { HybridKeyPair, HybridPurpose, hybridPublicKeyFromBase64, wrapHybrid } from "./hybrid";

/** The ids a legacy contact's key is bound to, in this order. */
export type LegacyContactIds = {
  /** The emergency access entry's id. */
  emergencyAccessId: string;
  /** The grantor's user id. */
  grantorId: string;
  /** The contact's (grantee's) user id. */
  granteeId: string;
};

/** A contact whose account has no quantum-safe key can't be given the grantor's key. */
export class KeykeeperLegacyContactNoHybridKeyError extends Error {
  constructor() {
    super(
      "Your legacy contact's account has no quantum-safe key yet. They need to sign in once with an up-to-date PassBundle app, then you can confirm them.",
    );
    this.name = "KeykeeperLegacyContactNoHybridKeyError";
  }
}

/** The context the wrap's associated data binds: the entry's id, the grantor's, the contact's. */
export function legacyContactContext(ids: LegacyContactIds): string[] {
  return [ids.emergencyAccessId, ids.grantorId, ids.granteeId];
}

/**
 * The contact's hybrid public key from its base64, as `GET /users/<id>/public-key`
 * gives it (`keykeeperKemPublicKey`). Missing means the account has none.
 */
export function legacyContactPublicKey(
  keykeeperKemPublicKey: string | null | undefined,
): Uint8Array {
  if (keykeeperKemPublicKey == null || keykeeperKemPublicKey === "") {
    throw new KeykeeperLegacyContactNoHybridKeyError();
  }
  return hybridPublicKeyFromBase64(keykeeperKemPublicKey);
}

/** The 64 bytes of a user key, from upstream's SymmetricCryptoKey or as they are. */
function keyBytes(key: Uint8Array | { toEncoded(): Uint8Array }): Uint8Array {
  return key instanceof Uint8Array ? key : key.toEncoded();
}

/**
 * The grantor's user key wrapped to the contact: a `pq1.` string for the
 * confirm request's `key`, or a key change's `keyEncrypted`. `randomness` is
 * for the tests; the apps leave it out.
 */
export function wrapLegacyContactKey(
  userKey: Uint8Array | { toEncoded(): Uint8Array },
  contactPublicKey: Uint8Array,
  ids: LegacyContactIds,
  randomness?: Uint8Array,
): Promise<string> {
  return wrapHybrid(
    contactPublicKey,
    HybridPurpose.LegacyContact,
    legacyContactContext(ids),
    keyBytes(userKey),
    randomness,
  );
}

/**
 * Opens the grantor's user key with the contact's own hybrid key pair. The
 * ids are what the contact's app knows of the entry they picked: its id, the
 * grantor the server lists for it, and their own user id; a wrap moved from
 * another entry, grantor, or person doesn't open. Refusals are HybridRefusal:
 * made by a newer app, or damaged.
 */
export function openLegacyContactKey(
  contactKeyPair: HybridKeyPair,
  wrap: string,
  ids: LegacyContactIds,
): Promise<Uint8Array> {
  return contactKeyPair.open(wrap, HybridPurpose.LegacyContact, legacyContactContext(ids));
}
