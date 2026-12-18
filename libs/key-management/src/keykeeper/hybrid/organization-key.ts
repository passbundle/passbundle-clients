// Keykeeper: giving someone an organization's key (DESIGN.md in the meta repo,
// "Quantum-safe encryption", "Key wrapping: one hybrid, in HPKE"): a
// quantum-safe wrap (purpose 1) to their account's hybrid public key, bound to
// the organization's id and their user id. Every way in (upstream's confirm
// and bulk confirm, the command-line tool's confirm, the background work and
// the MSP console, a family's waiting list) wraps through here. There's no RSA
// fallback: the server refuses RSA wraps, and someone with no hybrid key waits.
import { HybridKeyPair, HybridPurpose, hybridPublicKeyFromBase64, wrapHybrid } from "./hybrid";

/** Whom an organization's key is wrapped to. */
export type KeykeeperConfirmTarget = {
  /** Their account's id (the user id, not the membership's). */
  userId: string;
  /** Their account's quantum-safe public key, as the server lists it. */
  keykeeperKemPublicKey?: string | null;
};

/** Someone whose account has no quantum-safe key can't be given an organization's key. */
export class KeykeeperNoHybridKeyError extends Error {
  constructor() {
    super(
      "This person can't be let in yet: their account has no quantum-safe key. They need to sign in once with an up-to-date PassBundle app.",
    );
    this.name = "KeykeeperNoHybridKeyError";
  }
}

/** The 64 bytes of an organization's key, from upstream's SymmetricCryptoKey or as they are. */
function keyBytes(key: Uint8Array | { toEncoded(): Uint8Array }): Uint8Array {
  return key instanceof Uint8Array ? key : key.toEncoded();
}

/** An organization's key wrapped to a member: a `pq1.` string for the confirm request's `key`. */
export async function wrapOrganizationKey(
  organizationKey: Uint8Array | { toEncoded(): Uint8Array },
  organizationId: string,
  member: KeykeeperConfirmTarget,
): Promise<string> {
  if (member?.keykeeperKemPublicKey == null || member.keykeeperKemPublicKey === "") {
    throw new KeykeeperNoHybridKeyError();
  }
  return wrapHybrid(
    hybridPublicKeyFromBase64(member.keykeeperKemPublicKey),
    HybridPurpose.OrganizationKey,
    [organizationId, member.userId],
    keyBytes(organizationKey),
  );
}

/**
 * What a new organization's creator sends with it: its id (made here, a random
 * lowercase v4 UUID, so the owner's wrap can name it), its own hybrid pair (the
 * private form under the new organization's key, sealed by `seal`), and the
 * owner's wrap of the organization's key to the owner's own hybrid key.
 */
export async function newOrganizationKeys(
  organizationKey: Uint8Array | { toEncoded(): Uint8Array },
  owner: { userId: string; hybridKey: HybridKeyPair | null },
  seal: (privateForm: Uint8Array) => Promise<string>,
): Promise<{
  keykeeperId: string;
  keykeeperKemPublicKey: string;
  keykeeperKemPrivateKey: string;
  ownerKey: string;
}> {
  if (owner.hybridKey == null) {
    throw new KeykeeperNoHybridKeyError();
  }
  const keykeeperId = globalThis.crypto.randomUUID().toLowerCase();
  const organizationPair = await HybridKeyPair.generate();
  const ownerKey = await wrapHybrid(
    owner.hybridKey.publicKey,
    HybridPurpose.OrganizationKey,
    [keykeeperId, owner.userId],
    keyBytes(organizationKey),
  );
  return {
    keykeeperId,
    keykeeperKemPublicKey: organizationPair.publicKeyBase64(),
    keykeeperKemPrivateKey: await seal(organizationPair.privateForm()),
    ownerKey,
  };
}
