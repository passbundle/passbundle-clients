// Keykeeper: giving an organization's key to a member, making a new
// organization's quantum-safe parts, and an account's (DESIGN.md, "Quantum-safe
// encryption"): what every confirm and every creation sends.
import { newAccountHybridKeys, resealAccountHybridKey } from "./account-key";
import { HybridKeyPair, HybridPurpose, HybridRefusal } from "./hybrid";
import {
  KeykeeperNoHybridKeyError,
  newOrganizationKeys,
  wrapOrganizationKey,
} from "./organization-key";

const ORG = "0a3d6f9c-2e5b-4a8d-b1c4-7f0a3d6e9b27";
const USER = "4d8f5c2a-6b1e-4f3a-9c7d-2e5b8a1f0c3d";
const orgKey = () => crypto.getRandomValues(new Uint8Array(64));
const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("wrapOrganizationKey", () => {
  it("wraps the organization's key to the member's quantum-safe key, naming the organization and the member", async () => {
    const member = await HybridKeyPair.generate();
    const key = orgKey();
    const wrap = await wrapOrganizationKey(key, ORG, {
      userId: USER,
      keykeeperKemPublicKey: member.publicKeyBase64(),
    });
    expect(wrap).toMatch(/^pq1\./);
    expect(Array.from(await member.open(wrap, HybridPurpose.OrganizationKey, [ORG, USER]))).toEqual(
      Array.from(key),
    );
  });

  it("takes upstream's SymmetricCryptoKey as it is, its 64 bytes", async () => {
    const member = await HybridKeyPair.generate();
    const key = orgKey();
    const wrap = await wrapOrganizationKey({ toEncoded: () => key }, ORG, {
      userId: USER,
      keykeeperKemPublicKey: member.publicKeyBase64(),
    });
    expect(Array.from(await member.open(wrap, HybridPurpose.OrganizationKey, [ORG, USER]))).toEqual(
      Array.from(key),
    );
  });

  it("refuses someone with no quantum-safe key, or a key that isn't one, never falling back to RSA", async () => {
    for (const keykeeperKemPublicKey of [undefined, null, ""]) {
      await expect(
        wrapOrganizationKey(orgKey(), ORG, { userId: USER, keykeeperKemPublicKey }),
      ).rejects.toBeInstanceOf(KeykeeperNoHybridKeyError);
    }
    // An RSA public key (SubjectPublicKeyInfo) in its place.
    await expect(
      wrapOrganizationKey(orgKey(), ORG, {
        userId: USER,
        keykeeperKemPublicKey: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA",
      }),
    ).rejects.toBeInstanceOf(HybridRefusal);
  });
});

describe("newOrganizationKeys", () => {
  it("makes the id here, the organization's own pair, and the owner's wrap naming that id", async () => {
    const owner = await HybridKeyPair.generate();
    const key = orgKey();
    const sealed: Uint8Array[] = [];
    const made = await newOrganizationKeys(
      key,
      { userId: USER, hybridKey: owner },
      async (form) => {
        sealed.push(form);
        return "2.sealed|under|org-key";
      },
    );

    expect(made.keykeeperId).toMatch(V4);
    expect(made.keykeeperKemPrivateKey).toBe("2.sealed|under|org-key");
    // The organization's pair: its private form (format 1, MLKEM1024-P384, a
    // seed) makes the public key sent.
    expect(sealed).toHaveLength(1);
    expect(Array.from(sealed[0].subarray(0, 3))).toEqual([1, 0, 0x51]);
    expect((await HybridKeyPair.fromPrivateForm(sealed[0])).publicKeyBase64()).toBe(
      made.keykeeperKemPublicKey,
    );
    // The owner opens the organization's key for that id, and no other.
    const opened = await owner.open(made.ownerKey, HybridPurpose.OrganizationKey, [
      made.keykeeperId,
      USER,
    ]);
    expect(Array.from(opened)).toEqual(Array.from(key));
    await expect(
      owner.open(made.ownerKey, HybridPurpose.OrganizationKey, [ORG, USER]),
    ).rejects.toMatchObject({ stage: "open" });
  });

  it("makes a new id each time", async () => {
    const owner = await HybridKeyPair.generate();
    const seal = async () => "2.x|y|z";
    const a = await newOrganizationKeys(orgKey(), { userId: USER, hybridKey: owner }, seal);
    const b = await newOrganizationKeys(orgKey(), { userId: USER, hybridKey: owner }, seal);
    expect(a.keykeeperId).not.toBe(b.keykeeperId);
  });

  it("refuses an owner whose account has no quantum-safe key", async () => {
    await expect(
      newOrganizationKeys(orgKey(), { userId: USER, hybridKey: null }, async () => "2.x|y|z"),
    ).rejects.toBeInstanceOf(KeykeeperNoHybridKeyError);
  });
});

describe("an account's quantum-safe keys", () => {
  it("are made new at sign-up, the private form sealed by the caller", async () => {
    let sealed: Uint8Array | undefined;
    const made = await newAccountHybridKeys(async (form) => {
      sealed = form;
      return "2.sealed|under|user-key";
    });
    expect(made.keykeeperKemPrivateKey).toBe("2.sealed|under|user-key");
    expect(made.keykeeperKemPublicKey).toHaveLength(2224);
    expect((await HybridKeyPair.fromPrivateForm(sealed!)).publicKeyBase64()).toBe(
      made.keykeeperKemPublicKey,
    );
  });

  it("are sealed again from the same seed at a key change", async () => {
    const pair = await HybridKeyPair.generate();
    let sealed: Uint8Array | undefined;
    expect(
      await resealAccountHybridKey(pair, async (form) => {
        sealed = form;
        return "2.resealed";
      }),
    ).toBe("2.resealed");
    expect(Array.from(sealed!)).toEqual(Array.from(pair.privateForm()));
  });
});
