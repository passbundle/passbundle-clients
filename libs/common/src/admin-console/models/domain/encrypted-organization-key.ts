// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import { OrgKey, UserPrivateKey } from "../../../types/key";
import { EncryptedOrganizationKeyData } from "../data/encrypted-organization-key.data";

export abstract class BaseEncryptedOrganizationKey {
  abstract get encryptedOrganizationKey(): EncString;

  static fromData(data: EncryptedOrganizationKeyData) {
    switch (data.type) {
      case "organization":
        return new EncryptedOrganizationKey(data.key);

      case "provider":
        return new ProviderEncryptedOrganizationKey(data.key, data.providerId);

      default:
        return null;
    }
  }

  static isProviderEncrypted(
    key: EncryptedOrganizationKey | ProviderEncryptedOrganizationKey,
  ): key is ProviderEncryptedOrganizationKey {
    return key.toData().type === "provider";
  }
}

/**
 * Keykeeper: what opens a quantum-safe wrap: the account's hybrid key pair
 * (libs/key-management/src/keykeeper/hybrid). Purpose 1 is an organization's key.
 */
export interface KeykeeperHybridOpener {
  open(wrap: string, purpose: number, context: string[]): Promise<Uint8Array>;
}

/** Keykeeper: an organization key reaches a member only as a quantum-safe wrap. */
export const KEYKEEPER_HYBRID_WRAP_PREFIX = "pq1.";

export class EncryptedOrganizationKey implements BaseEncryptedOrganizationKey {
  constructor(private key: string) {}

  // Keykeeper: organization keys are quantum-safe wraps (`pq1.`), opened with
  // the account's hybrid key and bound to the organization and the member
  // (DESIGN.md, "Quantum-safe encryption", "Key wrapping: one hybrid, in
  // HPKE"). The old RSA wrap (type 4, or type 3) is never opened: a server
  // that sends one gets the organization's items left closed.
  get isHybrid(): boolean {
    return typeof this.key === "string" && this.key.startsWith(KEYKEEPER_HYBRID_WRAP_PREFIX);
  }

  async decryptHybrid(
    hybridKey: KeykeeperHybridOpener,
    organizationId: string,
    userId: string,
  ): Promise<OrgKey> {
    if (!this.isHybrid) {
      throw new Error("This organization's key isn't a quantum-safe one, so it isn't opened.");
    }
    const key = await hybridKey.open(this.key, 1, [organizationId, userId]);
    return new SymmetricCryptoKey(key) as OrgKey;
  }

  async decrypt(encryptService: EncryptService, privateKey: UserPrivateKey): Promise<OrgKey> {
    throw new Error("An organization's key is opened only as a quantum-safe one.");
  }

  get encryptedOrganizationKey() {
    return new EncString(this.key);
  }

  toData(): EncryptedOrganizationKeyData {
    return {
      type: "organization",
      key: this.key,
    };
  }
}

export class ProviderEncryptedOrganizationKey implements BaseEncryptedOrganizationKey {
  constructor(
    private key: string,
    private providerId: string,
  ) {}

  async decrypt(encryptService: EncryptService, providerKeys: Record<string, SymmetricCryptoKey>) {
    const decValue = await encryptService.unwrapSymmetricKey(
      new EncString(this.key),
      providerKeys[this.providerId],
    );
    if (decValue == null) {
      throw new Error("Failed to decrypt organization key");
    }
    return decValue as OrgKey;
  }

  get encryptedOrganizationKey() {
    return new EncString(this.key);
  }

  toData(): EncryptedOrganizationKeyData {
    return {
      type: "provider",
      key: this.key,
      providerId: this.providerId,
    };
  }
}
