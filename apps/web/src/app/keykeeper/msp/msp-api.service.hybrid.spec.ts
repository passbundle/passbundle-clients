// Keykeeper: a new organization or MSP client carries its id (made here), its
// quantum-safe key pair, and the owner's quantum-safe wrap of its key, never
// the RSA wrap upstream's makeOrgKey also makes (DESIGN.md, "Quantum-safe
// encryption", "Formats").
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { HybridKeyPair, HybridPurpose, KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  EncryptService,
  EncString,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { KeykeeperJoinSealer } from "../joining/join-sealer.service";
import { useNodeWebCrypto } from "../webcrypto.spec-util";

import { KeykeeperMspApiService } from "./msp-api.service";

const USER = "4d8f5c2a-6b1e-4f3a-9c7d-2e5b8a1f0c3d";
const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

useNodeWebCrypto();

async function setUp() {
  const owner = await HybridKeyPair.generate();
  const orgKey = new SymmetricCryptoKey(crypto.getRandomValues(new Uint8Array(64)));
  const posted: { path: string; body: any }[] = [];
  const apiService = mock<ApiService>();
  // What's posted is recorded, then the request stops there: the rest of
  // making one (seals, a sync) has tests of its own.
  apiService.send.mockImplementation(async (method: string, path: string, body: any) => {
    posted.push({ path, body });
    throw new Error("stop");
  });
  const legacyCompatKeyService = mock<LegacyCompatKeyService>();
  legacyCompatKeyService.makeOrgKey.mockResolvedValue([new EncString("4.cnNhLXdyYXA="), orgKey]);
  legacyCompatKeyService.makeKeyPair.mockResolvedValue([
    "cnNhLXB1YmxpYy1rZXk=",
    new EncString("2.cnNh|cHJpdmF0ZQ==|bWFj"),
  ]);
  const encryptService = mock<EncryptService>();
  encryptService.encryptString.mockResolvedValue(new EncString("2.bmFtZQ==|bmFtZQ==|bWFj"));
  encryptService.encryptBytes.mockResolvedValue(new EncString("2.aHlicmlk|cHJpdmF0ZQ==|bWFj"));
  const i18nService = mock<I18nService>();
  i18nService.t.mockReturnValue("Default collection");
  const keyService = mock<KeyService>();
  keyService.hybridKeyPair$.mockReturnValue(of(owner));
  const api = new KeykeeperMspApiService(
    apiService,
    { activeAccount$: of({ id: USER, email: "ana@acme.test" }) } as unknown as AccountService,
    legacyCompatKeyService,
    encryptService,
    i18nService,
    mock<SyncService>(),
    mock<KeykeeperJoinSealer>(),
    keyService,
  );
  return { api, owner, orgKey, posted, encryptService };
}

async function checkCreation(made: Awaited<ReturnType<typeof setUp>>, path: string): Promise<void> {
  const { owner, orgKey, posted, encryptService } = made;
  expect(posted.map((p) => p.path)).toEqual([path]);
  const body = posted[0].body;
  expect(body.keykeeperId).toMatch(V4);
  // The owner's wrap names that id, and opens to the organization's key.
  expect(body.key).toMatch(/^pq1\./);
  const opened = await owner.open(body.key, HybridPurpose.OrganizationKey, [
    body.keykeeperId,
    USER,
  ]);
  expect(Array.from(opened)).toEqual(Array.from(orgKey.toEncoded()));
  // The organization's own pair, its private form sealed under its key.
  expect(body.keykeeperKemPublicKey).toHaveLength(2224);
  expect(body.keykeeperKemPrivateKey).toBe("2.aHlicmlk|cHJpdmF0ZQ==|bWFj");
  const [form, key] = encryptService.encryptBytes.mock.calls[0];
  expect(key).toBe(orgKey);
  expect((await HybridKeyPair.fromPrivateForm(form)).publicKeyBase64()).toBe(
    body.keykeeperKemPublicKey,
  );
  // No RSA wrap anywhere in what's sent.
  expect(JSON.stringify(body)).not.toMatch(/"[3-6]\./);
}

describe("Creating an organization or an MSP's client, quantum-safe", () => {
  it("a company's own organization", async () => {
    const made = await setUp();
    await expect(made.api.createOrganization("Acme", "none")).rejects.toThrow("stop");
    await checkCreation(made, "/keykeeper/organizations");
  });

  it("an MSP's client", async () => {
    const made = await setUp();
    await expect(made.api.createClient("msp-1", "Acme Dental", "business")).rejects.toThrow("stop");
    await checkCreation(made, "/keykeeper/msp/msp-1/clients");
  });
});
