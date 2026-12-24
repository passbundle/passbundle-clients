// Keykeeper: the install command's pin and phrase come from the organization's
// quantum-safe key, made from its private form (never the public key the
// server reports, and never the RSA key): DESIGN.md in the meta repo,
// "Account recovery (piece 2)", and "Joins a hacked server can't forge".
import { createHash } from "node:crypto";

import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { OrgKey } from "@bitwarden/common/types/key";
import { HybridKeyPair, KeyService, hybridFingerprintPhrase } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  CryptoFunctionService,
  EncryptService,
  LegacyCompatKeyService,
} from "@bitwarden/legacy-crypto";

import { useNodeWebCrypto } from "../webcrypto.spec-util";

import { KeykeeperJoinSealer } from "./join-sealer.service";

const ORG = "0a3d6f9c-2e5b-4a8d-b1c4-7f0a3d6e9b27" as OrganizationId;
const ORG_KEY = { key: "the organization's key" } as unknown as OrgKey;

useNodeWebCrypto();

function setup(answer: Record<string, unknown>, privateForm: Uint8Array | null) {
  const apiService = mock<ApiService>();
  apiService.send.mockImplementation(async (method, path) => {
    if (method === "GET" && path === `/keykeeper/organizations/${ORG}/private-key`) {
      return answer;
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  const keyService = mock<KeyService>();
  keyService.orgKeys$.mockReturnValue(
    new BehaviorSubject({ [ORG]: ORG_KEY } as Record<OrganizationId, OrgKey>) as any,
  );
  const encryptService = mock<EncryptService>();
  encryptService.decryptString.mockResolvedValue("the join secret");
  encryptService.decryptBytes.mockResolvedValue(privateForm as any);
  const legacyCompatKeyService = mock<LegacyCompatKeyService>();
  const sealer = new KeykeeperJoinSealer(
    { activeAccount$: new BehaviorSubject({ id: "admin" }) } as unknown as AccountService,
    keyService,
    encryptService,
    mock<CryptoFunctionService>(),
    apiService,
    new FakeStateProvider(mockAccountServiceWith("admin" as UserId)),
    legacyCompatKeyService,
  );
  return { sealer, encryptService, legacyCompatKeyService };
}

describe("the install command's parts", () => {
  it("pins the organization's quantum-safe key, made from its private form, and shows its 8 words", async () => {
    const organization = await HybridKeyPair.generate();
    // The server's RSA private key isn't used; its public key is the private form's.
    const { sealer, encryptService, legacyCompatKeyService } = setup(
      {
        encryptedPrivateKey: "2.rsa|private|key",
        keykeeperKemPrivateKey: "2.hybrid|private|form",
        keykeeperKemPublicKey: organization.publicKeyBase64(),
      },
      organization.privateForm(),
    );

    const parts = await sealer.commandParts(ORG, "2.secret|secret|secret");

    expect(parts).toEqual({
      secret: "the join secret",
      fingerprint: createHash("sha256").update(organization.publicKey).digest("base64url"),
      phrase: await hybridFingerprintPhrase(ORG, organization.publicKey),
    });
    expect(parts!.phrase).toHaveLength(8);
    expect(encryptService.decryptBytes).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedString: "2.hybrid|private|form" }),
      ORG_KEY,
    );
    expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
    expect(legacyCompatKeyService.getFingerprint).not.toHaveBeenCalled();
  });

  it("makes no command parts when the server's public key isn't the one the private form makes", async () => {
    const organization = await HybridKeyPair.generate();
    const swapped = await HybridKeyPair.generate();
    const { sealer } = setup(
      {
        encryptedPrivateKey: "2.rsa|private|key",
        keykeeperKemPrivateKey: "2.hybrid|private|form",
        keykeeperKemPublicKey: swapped.publicKeyBase64(),
      },
      organization.privateForm(),
    );

    // The pin would name one key while members' web vaults wrap to another.
    expect(await sealer.commandParts(ORG, "2.secret|secret|secret")).toBeNull();
  });

  it("makes no command parts without the organization's quantum-safe private form", async () => {
    for (const answer of [
      { encryptedPrivateKey: "2.rsa|private|key" },
      { encryptedPrivateKey: "2.rsa|private|key", keykeeperKemPrivateKey: null },
      { encryptedPrivateKey: "2.rsa|private|key", keykeeperKemPrivateKey: "" },
    ]) {
      const { sealer, encryptService } = setup(answer, null);
      expect(await sealer.commandParts(ORG, "2.secret|secret|secret")).toBeNull();
      expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
    }
  });

  it("makes no command parts when the private form doesn't open", async () => {
    const { sealer } = setup({ keykeeperKemPrivateKey: "2.hybrid|private|form" }, null);
    expect(await sealer.commandParts(ORG, "2.secret|secret|secret")).toBeNull();
  });
});
