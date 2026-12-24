// Keykeeper: a legacy contact's key on the hybrid wrap (DESIGN.md in the meta
// repo, "Legacy contacts", "On the hybrid wrap"), against
// docs/vectors/legacy-contacts-v1.json (the copy beside this file), which Go's
// own HPKE checks in Tier 1.
import {
  hybridFingerprintPhrase,
  HybridKeyPair,
  HybridPurpose,
  HybridRefusal,
  hybridPublicKeyFromBase64,
} from "./hybrid";
import * as wrapVectors from "./hybrid-wrap-v1.vectors.json";
import {
  KeykeeperLegacyContactNoHybridKeyError,
  legacyContactContext,
  legacyContactPublicKey,
  openLegacyContactKey,
  wrapLegacyContactKey,
} from "./legacy-contact-key";
import * as vectors from "./legacy-contacts-v1.vectors.json";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const reader = (name: string) => {
  const key = wrapVectors.keys.find((k) => k.name === name);
  if (key == null) {
    throw new Error(`no key ${name}`);
  }
  return HybridKeyPair.fromSeed(hex(key.seed));
};
const ids = {
  emergencyAccessId: vectors.emergencyAccessId,
  grantorId: vectors.grantor.userId,
  granteeId: vectors.contact.userId,
};
const idsOf = (context: string[]) => ({
  emergencyAccessId: context[0],
  grantorId: context[1],
  granteeId: context[2],
});

describe("a legacy contact's key, against legacy-contacts-v1.json", () => {
  it("binds the entry's id, the grantor's, and the contact's, in that order", () => {
    expect(legacyContactContext(ids)).toEqual(vectors.wraps[0].context);
    expect(vectors.wraps[1].context).toEqual(vectors.wraps[0].context);
  });

  it("the contact's key is her seed's, and the grantor reads her 8-word phrase", async () => {
    const cleo = await HybridKeyPair.fromSeed(hex(vectors.contact.seed));
    expect(cleo.publicKeyBase64()).toBe(vectors.contact.publicKey);
    const publicKey = legacyContactPublicKey(vectors.contact.publicKey);
    expect(await hybridFingerprintPhrase(vectors.contact.userId, publicKey)).toEqual(
      vectors.contact.phrase,
    );
  });

  it.each(vectors.wraps.map((w) => [w.name, w] as const))(
    "%s: makes it byte for byte from its randomness, and the contact opens it",
    async (_, w) => {
      const contact = legacyContactPublicKey(vectors.contact.publicKey);
      const made = await wrapLegacyContactKey(
        hex(w.key),
        contact,
        idsOf(w.context),
        hex(w.kem.randomness),
      );
      expect(made).toBe(w.wrap);
      const cleo = await reader(w.recipient);
      expect(toHex(await openLegacyContactKey(cleo, w.wrap, idsOf(w.context)))).toBe(w.key);
    },
  );

  it("wraps the grantor's key at confirm, and the new one after the key change", () => {
    expect(vectors.wraps.map((w) => [w.when, w.key])).toEqual([
      ["confirm", vectors.grantor.userKeyBefore],
      ["key change", vectors.grantor.userKeyAfter],
    ]);
    // Each with an encapsulation of its own.
    expect(vectors.wraps[0].kem.enc).not.toBe(vectors.wraps[1].kem.enc);
  });

  it.each(vectors.refusals.map((r) => [r.name, r] as const))(
    "refuses %s where the vectors say",
    async (_, r) => {
      const me = await reader(r.reader);
      let refusal: unknown;
      try {
        // The app always names three ids; a context of another length is the
        // wrap's primitive's to refuse.
        await (r.context.length === 3
          ? openLegacyContactKey(me, r.wrap, idsOf(r.context))
          : me.open(r.wrap, HybridPurpose.LegacyContact, r.context));
      } catch (e) {
        refusal = e;
      }
      expect(refusal).toBeInstanceOf(HybridRefusal);
      expect((refusal as HybridRefusal).stage).toBe(r.refusedAt);
      expect((refusal as HybridRefusal).newer).toBe(r.outcome === "newer");
    },
  );

  it("new wraps differ each time, and each opens only for its entry, grantor, and contact", async () => {
    const cleo = await HybridKeyPair.fromSeed(hex(vectors.contact.seed));
    const key = crypto.getRandomValues(new Uint8Array(64));
    const first = await wrapLegacyContactKey(key, cleo.publicKey, ids);
    const second = await wrapLegacyContactKey({ toEncoded: () => key }, cleo.publicKey, ids);
    expect(first).not.toBe(second);
    for (const wrap of [first, second]) {
      expect(Array.from(await openLegacyContactKey(cleo, wrap, ids))).toEqual(Array.from(key));
      await expect(
        openLegacyContactKey(cleo, wrap, {
          ...ids,
          grantorId: ids.granteeId,
          granteeId: ids.grantorId,
        }),
      ).rejects.toMatchObject({ stage: "open" });
    }
  });

  it("refuses a contact with no quantum-safe key, or an RSA key in its place, never falling back to RSA", () => {
    for (const missing of [undefined, null, ""]) {
      expect(() => legacyContactPublicKey(missing)).toThrow(KeykeeperLegacyContactNoHybridKeyError);
    }
    expect(() => legacyContactPublicKey("MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA")).toThrow(
      HybridRefusal,
    );
    expect(hybridPublicKeyFromBase64(vectors.contact.publicKey)).toEqual(
      legacyContactPublicKey(vectors.contact.publicKey),
    );
  });
});
