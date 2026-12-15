// Keykeeper: the hybrid wrap against docs/vectors/hybrid-wrap-v1.json and the
// official vectors it's made from (draft-ietf-hpke-pq-05 A.6 and
// draft-irtf-cfrg-concrete-hybrid-kems-04 B.3), copied beside this file; tier 1
// checks each copy is the meta repo's. Every key, wrap, and refusal, and every
// value of the official vectors this module computes.
import * as b3 from "./concrete-hybrid-kems-04-b3.vectors.json";
import * as a6 from "./hpke-pq-05-a6.vectors.json";
import {
  HYBRID_PHRASE_WORDS,
  HYBRID_PREFIX,
  HybridKeyPair,
  HybridPurpose,
  HybridRefusal,
  hpkeExport,
  hpkeKeySchedule,
  hpkeSeal,
  hybridEncapsulate,
  hybridFingerprintPhrase,
  hybridInfo,
  hybridPublicKeyFromBase64,
  hybridPublicKeyHash,
  toBase64,
  wrapHybrid,
} from "./hybrid";
import * as vectors from "./hybrid-wrap-v1.vectors.json";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

type Key = (typeof vectors.keys)[number];
const keyNamed = (name: string): Key => {
  const key = vectors.keys.find((k) => k.name === name);
  if (key == null) {
    throw new Error(`no key ${name}`);
  }
  return key;
};
const reader = (name: string) => HybridKeyPair.fromSeed(hex(keyNamed(name).seed));

async function refusal(promise: Promise<unknown>): Promise<HybridRefusal> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(HybridRefusal);
    return e as HybridRefusal;
  }
  throw new Error("it opened");
}

// A type 2 string (AES-256-CBC, then HMAC-SHA256 over the IV and ciphertext),
// opened here with WebCrypto, for the vectors' private forms.
async function openType2(text: string, key: Uint8Array): Promise<Uint8Array> {
  const [iv, ct, mac] = text
    .slice(2)
    .split("|")
    .map((p) => Uint8Array.from(atob(p), (c) => c.charCodeAt(0)));
  const macKey = await crypto.subtle.importKey(
    "raw",
    key.slice(32),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signed = new Uint8Array(iv.length + ct.length);
  signed.set(iv);
  signed.set(ct, iv.length);
  expect(await crypto.subtle.verify("HMAC", macKey, mac, signed)).toBe(true);
  const encKey = await crypto.subtle.importKey("raw", key.slice(0, 32), "AES-CBC", false, [
    "decrypt",
  ]);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, encKey, ct));
}

describe("the hybrid wrap", () => {
  describe("draft-ietf-hpke-pq-05, A.6 (MLKEM1024-P384, HKDF-SHA384, AES-256-GCM)", () => {
    const v = a6.vectors[0];

    it("makes pkRm from skRm, and enc and the shared secret from ikmE", async () => {
      expect([v.mode, v.kem_id, v.kdf_id, v.aead_id]).toEqual([0, 0x51, 2, 2]);
      const key = await HybridKeyPair.fromSeed(hex(v.skRm));
      expect(toHex(key.publicKey.subarray(3))).toBe(v.pkRm);
      const { sharedSecret, enc } = await hybridEncapsulate(hex(v.pkRm), hex(v.ikmE));
      expect(toHex(enc)).toBe(v.enc);
      expect(toHex(sharedSecret)).toBe(v.shared_secret);
      expect(toHex(await key.decapsulate(hex(v.enc)))).toBe(v.shared_secret);
    });

    it("runs the key schedule, every encryption, and every export", async () => {
      const ks = await hpkeKeySchedule(hex(v.shared_secret), hex(v.info));
      expect(toHex(ks.key)).toBe(v.key);
      expect(toHex(ks.baseNonce)).toBe(v.base_nonce);
      expect(toHex(ks.exporterSecret)).toBe(v.exporter_secret);
      for (let i = 0; i < v.sequence_number.length; i++) {
        const nonce = ks.baseNonce.slice();
        nonce[11] ^= v.sequence_number[i] & 0xff;
        nonce[10] ^= (v.sequence_number[i] >> 8) & 0xff;
        expect(toHex(nonce)).toBe(v.nonce[i]);
        const ct = await hpkeSeal(ks.key, nonce, hex(v.aad[i]), hex(v.pt[i]));
        expect(toHex(ct)).toBe(v.ct[i]);
      }
      for (let i = 0; i < v.exporter_context.length; i++) {
        const exported = await hpkeExport(ks.exporterSecret, hex(v.exporter_context[i]), v.L[i]);
        expect(toHex(exported)).toBe(v.exported_value[i]);
      }
    });
  });

  it("passes draft-irtf-cfrg-concrete-hybrid-kems-04, B.3 (MLKEM1024-P384)", async () => {
    expect(b3.vectors.length).toBe(10);
    for (const v of b3.vectors) {
      const key = await HybridKeyPair.fromSeed(hex(v.seed));
      expect(toHex(key.publicKey.subarray(3))).toBe(v.encapsulation_key);
      const { sharedSecret, enc } = await hybridEncapsulate(
        hex(v.encapsulation_key),
        hex(v.randomness),
      );
      expect(toHex(enc)).toBe(v.ciphertext);
      expect(toHex(sharedSecret)).toBe(v.shared_secret);
      expect(toHex(await key.decapsulate(hex(v.ciphertext)))).toBe(v.shared_secret);
    }
  });

  it("makes each key from its seed, with its encodings, hash, private form, and 8-word phrase", async () => {
    expect(vectors.suite.prefix).toBe(HYBRID_PREFIX);
    for (const p of vectors.purposes) {
      expect(toHex(hybridInfo(p.purpose as HybridPurpose))).toBe(p.info);
    }
    for (const k of vectors.keys) {
      const key = await HybridKeyPair.fromSeed(hex(k.seed));
      expect(key.publicKeyBase64()).toBe(k.publicKey);
      expect(key.publicKeyBase64().length).toBe(2224);
      expect(toHex(await hybridPublicKeyHash(key.publicKey))).toBe(k.sha256);
      expect(toHex(key.privateForm())).toBe(k.privateForm);
      expect((await HybridKeyPair.fromPrivateForm(key.privateForm())).publicKeyBase64()).toBe(
        k.publicKey,
      );
      expect(toBase64(hybridPublicKeyFromBase64(k.publicKey))).toBe(k.publicKey);
      if ("privateFormType2" in k && k.privateFormType2 != null) {
        const form = await openType2(k.privateFormType2, hex(k.privateFormKey));
        expect(toHex(form)).toBe(k.privateForm);
      }
      if ("phrase" in k && k.phrase != null) {
        expect(k.phrase.length).toBe(HYBRID_PHRASE_WORDS);
        expect(await key.fingerprintPhrase(k.id)).toEqual(k.phrase);
        expect(await hybridFingerprintPhrase(k.id, key.publicKey)).toEqual(k.phrase);
      }
    }
  });

  it("refuses a private form this version doesn't know as made by a newer app", async () => {
    const form = (await HybridKeyPair.fromSeed(new Uint8Array(32).fill(7))).privateForm();
    const newer = async (bytes: Uint8Array) => {
      try {
        await HybridKeyPair.fromPrivateForm(bytes);
      } catch (e) {
        return (e as HybridRefusal).newer;
      }
      throw new Error("it took it");
    };
    expect(await newer(Uint8Array.from([2, ...form.subarray(1)]))).toBe(true);
    expect(await newer(Uint8Array.from([1, 0, 0x50, ...form.subarray(3)]))).toBe(true);
    expect(await newer(form.subarray(0, 34))).toBe(false);
    expect(await newer(new Uint8Array(0))).toBe(false);
  });

  it("opens every wrap, and makes each again exactly from its randomness", async () => {
    for (const w of vectors.wraps) {
      const key = await reader(w.recipient);
      expect(w.wrap.length).toBe(2384);
      const opened = await key.open(w.wrap, w.purpose as HybridPurpose, w.context);
      expect(toHex(opened)).toBe(w.key);
      const made = await wrapHybrid(
        key.publicKey,
        w.purpose as HybridPurpose,
        w.context,
        hex(w.key),
        hex(w.kem.randomness),
      );
      expect(made).toBe(w.wrap);
    }
  });

  it("refuses every refusal where the vectors say, newer or damaged", async () => {
    expect(vectors.refusals.length).toBeGreaterThanOrEqual(50);
    for (const r of vectors.refusals) {
      const why = await refusal(
        (await reader(r.reader)).open(r.wrap, r.purpose as HybridPurpose, r.context),
      );
      expect({ name: r.name, stage: why.stage, newer: why.newer }).toEqual({
        name: r.name,
        stage: r.refusedAt,
        newer: r.outcome === "newer",
      });
    }
  });

  it("takes the public keys the server takes, and no others", () => {
    for (const f of vectors.forms.publicKeys) {
      let valid = true;
      try {
        hybridPublicKeyFromBase64(f.value);
      } catch {
        valid = false;
      }
      expect({ name: f.name, valid }).toEqual({ name: f.name, valid: f.valid });
    }
  });

  it("wraps to new keys and refuses another key, purpose, or context", async () => {
    const ana = await HybridKeyPair.generate();
    const ben = await HybridKeyPair.generate();
    expect(ana.publicKeyBase64()).not.toBe(ben.publicKeyBase64());
    const orgKey = crypto.getRandomValues(new Uint8Array(64));
    const context = [
      "0a3d6f9c-2e5b-4a8d-b1c4-7f0a3d6e9b27",
      "4d8f5c2a-6b1e-4f3a-9c7d-2e5b8a1f0c3d",
    ];
    const wrap = await wrapHybrid(ana.publicKey, HybridPurpose.OrganizationKey, context, orgKey);
    expect(wrap.startsWith(HYBRID_PREFIX)).toBe(true);
    expect(wrap.length).toBe(2384);
    expect(toHex(await ana.open(wrap, HybridPurpose.OrganizationKey, context))).toBe(toHex(orgKey));
    const again = await wrapHybrid(ana.publicKey, HybridPurpose.OrganizationKey, context, orgKey);
    expect(again).not.toBe(wrap);
    expect((await refusal(ben.open(wrap, HybridPurpose.OrganizationKey, context))).stage).toBe(
      "recipient",
    );
    expect((await refusal(ana.open(wrap, HybridPurpose.AccountRecovery, context))).stage).toBe(
      "purpose",
    );
    expect(
      (await refusal(ana.open(wrap, HybridPurpose.OrganizationKey, [context[0], "someone else"])))
        .stage,
    ).toBe("open");
  });
});
