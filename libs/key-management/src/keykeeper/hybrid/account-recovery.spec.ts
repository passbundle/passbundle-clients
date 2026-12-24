// Keykeeper: account recovery, quantum-safe, against
// docs/vectors/recovery-at-unlock-v2.json (a copy beside this file; tier 1
// checks it's the meta repo's, and Go checks every value): which key from the
// server a pin takes, the pin's form, the member's recovery key opened as
// Recover account opens it, each refusal at its stage, and new wraps that open
// only for their organization and member.
import {
  KeykeeperOrganizationKeyMismatchError,
  KeykeeperNoOrganizationRecoveryKeyError,
  checkOrganizationKeyPair,
  KeykeeperRecoveryKeyRefusedError,
  openRecoveryKey,
  organizationRecoveryKey,
  pinnedRecoveryKey,
  recoveryContext,
  recoveryPinForm,
  recoveryPinOf,
  wrapUserKeyForRecovery,
} from "./account-recovery";
import { HybridKeyPair, HybridPurpose, HybridRefusal, fromBase64Strict } from "./hybrid";
import * as vectors from "./recovery-at-unlock-v2.vectors.json";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const b64 = (s: string) => {
  const bytes = fromBase64Strict(s);
  if (bytes == null) {
    throw new Error("not base64");
  }
  return bytes;
};
const organization = () => HybridKeyPair.fromSeed(hex(vectors.organization.seed));
const ORG = vectors.organization.id;
const USER = vectors.enrollment.userId;

describe("the organization's key and its pin", () => {
  it("is the vectors' key, made from its seed, and its pin is the SHA-256 of all 1,668 bytes", async () => {
    const pair = await organization();
    expect(pair.publicKeyBase64()).toBe(vectors.organization.publicKey);
    expect(await recoveryPinOf(pair.publicKey)).toBe(vectors.organization.fingerprint);
    expect(await recoveryPinOf(b64(vectors.other.publicKey))).toBe(vectors.other.fingerprint);
    // Version 1's pin is the SHA-256 of the RSA key's SPKI, made the same way.
    expect(await recoveryPinOf(b64(vectors.old.publicKey))).toBe(vectors.old.fingerprint);
  });

  it.each(vectors.checks.map((c) => [c.why, c] as const))(
    "takes only the pinned hybrid key from the server's answer: %s",
    async (_why, check) => {
      const taken = await pinnedRecoveryKey(check.answer, check.pin);
      expect(taken != null).toBe(check.takes);
      if (taken != null) {
        expect(Array.from(taken)).toEqual(Array.from(b64(vectors.organization.publicKey)));
      }
    },
  );

  it("takes nothing without a pin, or without an answer", async () => {
    const answer = { keykeeperKemPublicKey: vectors.organization.publicKey };
    expect(await pinnedRecoveryKey(answer, null)).toBeNull();
    expect(await pinnedRecoveryKey(answer, "")).toBeNull();
    expect(await pinnedRecoveryKey(null, vectors.organization.fingerprint)).toBeNull();
  });

  it.each(vectors.pinForms.map((f) => [f.why, f] as const))(
    "a pin's form is version 1's: %s",
    async (_why, form) => {
      expect(recoveryPinForm(form.value)).toBe(form.pin);
      // And the pin the key check takes is that form: the organization's key
      // is taken for its own pin however it's padded, and for nothing else.
      const taken = await pinnedRecoveryKey(
        { keykeeperKemPublicKey: vectors.organization.publicKey },
        form.value,
      );
      expect(taken != null).toBe(form.pin === vectors.organization.fingerprint);
    },
  );

  it("reads the organization's key only where the hybrid key goes, never the RSA key", () => {
    expect(() => organizationRecoveryKey({})).toThrow(KeykeeperNoOrganizationRecoveryKeyError);
    expect(() => organizationRecoveryKey(null)).toThrow(KeykeeperNoOrganizationRecoveryKeyError);
    expect(() => organizationRecoveryKey({ keykeeperKemPublicKey: "" })).toThrow(
      KeykeeperNoOrganizationRecoveryKeyError,
    );
    expect(() => organizationRecoveryKey({ keykeeperKemPublicKey: vectors.old.publicKey })).toThrow(
      HybridRefusal,
    );
    // A key of the right form whose halves aren't keys (the vectors' checks).
    const notKeys = vectors.checks.filter((c) => /coefficient|off the curve/.test(c.why));
    expect(notKeys).toHaveLength(2);
    for (const check of notKeys) {
      expect(() => organizationRecoveryKey(check.answer)).toThrow(HybridRefusal);
    }
    expect(
      Array.from(
        organizationRecoveryKey({ keykeeperKemPublicKey: vectors.organization.publicKey }),
      ),
    ).toEqual(Array.from(b64(vectors.organization.publicKey)));
  });
});

describe("the member's recovery key", () => {
  it("is the vectors' wrap, made from its randomness, and Recover account opens it", async () => {
    expect(vectors.enrollment.context).toEqual(recoveryContext(ORG, USER));
    const userKey = await openRecoveryKey(
      await organization(),
      vectors.enrollment.resetPasswordKey,
      ORG,
      USER,
    );
    expect(Array.from(userKey)).toEqual(Array.from(b64(vectors.enrollment.userKey)));
    // The two requests at unlock, as the vectors say.
    expect(vectors.enrollment.requests[0]).toEqual({
      method: "GET",
      path: `/api/organizations/${ORG}/keys`,
    });
    expect(vectors.enrollment.requests[1].body?.resetPasswordKey).toBe(
      vectors.enrollment.resetPasswordKey,
    );
  });

  it.each(vectors.opening.map((o) => [o.name, o] as const))(
    "Recover account refuses %s, at its stage",
    async (_name, o) => {
      const pair = await organization();
      // The stage, from the wrap's own opening.
      const stage = await pair
        .open(o.wrap, HybridPurpose.AccountRecovery, o.context)
        .then(() => "opened")
        .catch((e: HybridRefusal) => e);
      expect(stage).toBeInstanceOf(HybridRefusal);
      expect((stage as HybridRefusal).stage).toBe(o.refusedAt);
      // Made by a newer app for a format or suite it doesn't know, damaged otherwise.
      expect((stage as HybridRefusal).newer).toBe(o.outcome === "newer");
      // And Recover account says so, never a guess.
      const error = await openRecoveryKey(pair, o.wrap, o.context[0], o.context[1] ?? "").catch(
        (e) => e,
      );
      expect(error).toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
    },
  );

  it("wraps a user key to the organization's key, for that organization and member only", async () => {
    const pair = await organization();
    const userKey = crypto.getRandomValues(new Uint8Array(64));
    const wrap = await wrapUserKeyForRecovery(userKey, ORG, USER, pair.publicKey);
    expect(wrap).toMatch(/^pq1\./);
    expect(wrap).not.toBe(await wrapUserKeyForRecovery(userKey, ORG, USER, pair.publicKey));
    expect(Array.from(await openRecoveryKey(pair, wrap, ORG, USER))).toEqual(Array.from(userKey));
    // Its header says account recovery, and names the organization's key.
    const raw = b64(wrap.slice(4));
    expect(raw[7]).toBe(HybridPurpose.AccountRecovery);
    // Not for another member, another organization, or another key.
    await expect(openRecoveryKey(pair, wrap, ORG, vectors.other.id)).rejects.toBeInstanceOf(
      KeykeeperRecoveryKeyRefusedError,
    );
    await expect(openRecoveryKey(pair, wrap, vectors.other.id, USER)).rejects.toBeInstanceOf(
      KeykeeperRecoveryKeyRefusedError,
    );
    await expect(
      openRecoveryKey(await HybridKeyPair.generate(), wrap, ORG, USER),
    ).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
    // Not as an organization's key either.
    await expect(
      pair.open(wrap, HybridPurpose.OrganizationKey, [ORG, USER]),
    ).rejects.toBeInstanceOf(HybridRefusal);
  });

  it("takes upstream's SymmetricCryptoKey as it is, its 64 bytes", async () => {
    const pair = await organization();
    const userKey = crypto.getRandomValues(new Uint8Array(64));
    const wrap = await wrapUserKeyForRecovery(
      { toEncoded: () => userKey },
      ORG,
      USER,
      pair.publicKey,
    );
    expect(Array.from(await openRecoveryKey(pair, wrap, ORG, USER))).toEqual(Array.from(userKey));
  });

  it("refuses to wrap without both ids, or to an RSA key", async () => {
    const pair = await organization();
    const userKey = crypto.getRandomValues(new Uint8Array(64));
    await expect(wrapUserKeyForRecovery(userKey, "", USER, pair.publicKey)).rejects.toThrow();
    await expect(wrapUserKeyForRecovery(userKey, ORG, "", pair.publicKey)).rejects.toThrow();
    await expect(
      wrapUserKeyForRecovery(userKey, ORG, USER, b64(vectors.old.publicKey)),
    ).rejects.toBeInstanceOf(HybridRefusal);
  });
});

describe("the organization's key pair, where an owner or admin holds the organization key", () => {
  const sealed = "2.the|private|form";
  const opener = (form: Uint8Array | null) => async (text: string) => {
    expect(text).toBe(sealed);
    return form;
  };

  it("takes a public key that its private form makes", async () => {
    const pair = await organization();
    await expect(
      checkOrganizationKeyPair(
        { keykeeperKemPublicKey: pair.publicKeyBase64(), keykeeperKemPrivateKey: sealed },
        opener(pair.privateForm()),
      ),
    ).resolves.toBeUndefined();
  });

  it("refuses a public key that isn't the one its private form makes", async () => {
    const pair = await organization();
    const other = await HybridKeyPair.generate();
    await expect(
      checkOrganizationKeyPair(
        { keykeeperKemPublicKey: other.publicKeyBase64(), keykeeperKemPrivateKey: sealed },
        opener(pair.privateForm()),
      ),
    ).rejects.toBeInstanceOf(KeykeeperOrganizationKeyMismatchError);
  });

  it("refuses a private form that doesn't open, or isn't one", async () => {
    const pair = await organization();
    for (const form of [null, new Uint8Array(35), new Uint8Array(3)]) {
      await expect(
        checkOrganizationKeyPair(
          { keykeeperKemPublicKey: pair.publicKeyBase64(), keykeeperKemPrivateKey: sealed },
          opener(form),
        ),
      ).rejects.toBeInstanceOf(KeykeeperOrganizationKeyMismatchError);
    }
  });

  it("has nothing to check where the server gives no private form (anyone but an owner or admin)", async () => {
    const pair = await organization();
    const open = jest.fn();
    await expect(
      checkOrganizationKeyPair({ keykeeperKemPublicKey: pair.publicKeyBase64() }, open),
    ).resolves.toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });
});
