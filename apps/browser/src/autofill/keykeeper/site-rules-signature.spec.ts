/**
 * @jest-environment node
 */
// Keykeeper: a site rules feed's signature (site-rules-signature.ts): an
// operator's feed with its key, and PassBundle's with a signing key a root
// certified, against the meta repo's vectors (docs/vectors/signed-releases-v2.json,
// this folder's copy) and feeds these tests sign with the vectors' fixed test
// keys, with Node's own crypto (OpenSSL), independently of noble.
import {
  createHash,
  createPrivateKey,
  PrivateKeyInput,
  sign,
  SignKeyObjectInput,
  webcrypto,
} from "node:crypto";

import v2 from "./signed-releases-v2.vectors.json";
import { feedSignatureChecks, type FeedTrust, operatorKey } from "./site-rules-signature";

type TestKey = keyof typeof v2.keys;

const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const utf8 = (text: string) => new TextEncoder().encode(text);
const LABEL = Buffer.from("COMPSIG-MLDSA87-ECDSA-P384-SHA512");
const SITE_RULES = "PassBundle site rules v2";
const SIGNING_KEY = "PassBundle signing key v1";
const NOW = Date.parse("2026-12-15T12:00:00Z");
const ROOTS: FeedTrust = { kind: "passbundle", roots: [v2.keys.root.publicKey] };

/** A composite signature in base64 with one of the vectors' keys, by Node's crypto. */
function signWith(name: TestKey, ctx: string, message: Uint8Array): string {
  const k = v2.keys[name];
  const mlDsa = createPrivateKey({
    key: Buffer.from(k.mldsaSeed, "hex"),
    format: "raw-seed",
    asymmetricKeyType: "ml-dsa-87",
  } as unknown as PrivateKeyInput);
  const ecdsa = createPrivateKey({
    key: Buffer.concat([
      Buffer.from("303e0201010430", "hex"),
      Buffer.from(k.ecdsaPrivate, "hex"),
      Buffer.from("a00706052b81040022", "hex"),
    ]),
    format: "der",
    type: "sec1",
  });
  const ctxBytes = Buffer.from(ctx);
  const m = Buffer.concat([
    Buffer.from("CompositeAlgorithmSignatures2025"),
    LABEL,
    Buffer.from([ctxBytes.length]),
    ctxBytes,
    createHash("sha512").update(message).digest(),
  ]);
  return Buffer.concat([
    sign(null, m, { key: mlDsa, context: LABEL } as unknown as SignKeyObjectInput),
    sign("sha384", m, { key: ecdsa, dsaEncoding: "der" }),
  ]).toString("base64");
}

/** A root's `signingKey` block for a feed's manifest. */
function certify(root: TestKey, key: TestKey, start: string, end: string, ctx = SIGNING_KEY) {
  const keyBytes = Buffer.from(v2.keys[key].publicKey, "base64");
  const message = Buffer.concat([
    keyBytes,
    Buffer.from([0]),
    Buffer.from(start),
    Buffer.from([0]),
    Buffer.from(end),
  ]);
  return { key: v2.keys[key].publicKey, start, end, signature: signWith(root, ctx, message) };
}

/** A feed's manifest and its .csig, as tools/site-rules/sign.mjs writes them. */
function feed({
  signer = "test" as TestKey,
  issued = "2026-12-14T00:00:00Z",
  // null for none (undefined takes this default).
  signingKey = certify("root", "test", "2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z") as Record<
    string,
    unknown
  > | null,
} = {}) {
  const sha = "a".repeat(64);
  const manifest = JSON.stringify({
    maps: { forms: { v1: { filename: `forms-${sha.slice(0, 16)}.json`, cid: sha, sha256: sha } } },
    passbundle: { sequence: 1, issued, expires: "2026-12-28T00:00:00Z", signingKey },
  });
  return {
    manifest: utf8(manifest),
    signature: `${signWith(signer, SITE_RULES, utf8(manifest))}\n`,
  };
}

const checks = (f: { manifest: Uint8Array; signature: string }, trust: FeedTrust, now = NOW) =>
  feedSignatureChecks(f.manifest, f.signature, trust, now, subtle);

describe("an operator's feed, with its server's key", () => {
  const operator = (name: TestKey): FeedTrust => ({
    kind: "operator",
    key: v2.keys[name].publicKey,
  });

  it("takes the vectors' feed signed for the feed, and no other use's", async () => {
    for (const s of v2.signed) {
      expect(
        await feedSignatureChecks(utf8(s.manifest), s.signature, operator("test"), NOW, subtle),
      ).toBe(s.use === "siteRules");
    }
  });

  it("refuses every change to the feed's vector", async () => {
    const refused = v2.refused.filter((r) => r.use === "siteRules");
    expect(refused.length).toBeGreaterThanOrEqual(17);
    for (const r of refused) {
      expect(
        await feedSignatureChecks(
          utf8(r.manifest),
          r.signature,
          operator(r.key as TestKey),
          NOW,
          subtle,
        ),
      ).toBe(false);
    }
  });

  it("takes only the key its server names", async () => {
    expect(await checks(feed(), operator("test"))).toBe(true);
    expect(await checks(feed(), operator("other"))).toBe(false);
    expect(await checks(feed(), { kind: "operator", key: "not a key" })).toBe(false);
  });

  it("reads a key only as a composite public key in base64", () => {
    expect(operatorKey(v2.keys.test.publicKey)).toBe(v2.keys.test.publicKey);
    for (const bad of [
      "8bb04e1c1b83dddf311f5bcddf7c50ede3c0802f47ec796e2a131cf41298d9f3",
      ` ${v2.keys.test.publicKey}`,
      v2.keys.test.publicKey.slice(4),
      "",
      null,
      42,
    ]) {
      expect(operatorKey(bad)).toBeNull();
    }
  });
});

describe("PassBundle's feed, with a signing key a root certified", () => {
  it("takes a feed signed by a signing key the root certified, within its dates", async () => {
    expect(await checks(feed(), ROOTS)).toBe(true);
    // At its start and its end, both included.
    expect(await checks(feed(), ROOTS, Date.parse("2026-12-01T00:00:00Z"))).toBe(true);
    expect(
      await checks(
        feed({ issued: "2027-03-01T00:00:00Z" }),
        ROOTS,
        Date.parse("2027-03-01T00:00:00Z"),
      ),
    ).toBe(true);
  });

  it("refuses it once the signing key's dates are over, or before they start, by the clock", async () => {
    expect(await checks(feed(), ROOTS, Date.parse("2027-03-01T00:00:01Z"))).toBe(false);
    expect(await checks(feed(), ROOTS, Date.parse("2026-11-30T23:59:59Z"))).toBe(false);
  });

  it("refuses a feed issued outside the signing key's dates, even when the clock is within them", async () => {
    expect(await checks(feed({ issued: "2026-11-30T23:59:59Z" }), ROOTS)).toBe(false);
    const short = certify("root", "test", "2026-12-01T00:00:00Z", "2026-12-10T00:00:00Z");
    expect(
      await checks(
        feed({ issued: "2026-12-11T00:00:00Z", signingKey: short }),
        ROOTS,
        Date.parse("2026-12-09T00:00:00Z"),
      ),
    ).toBe(false);
  });

  it("refuses a feed with no signing key, or one no root of ours certified", async () => {
    expect(await checks(feed({ signingKey: null }), ROOTS)).toBe(false);
    const byOther = certify("other", "test", "2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z");
    expect(await checks(feed({ signingKey: byOther }), ROOTS)).toBe(false);
    expect(await checks(feed(), { kind: "passbundle", roots: [] })).toBe(false);
    expect(await checks(feed(), { kind: "passbundle", roots: [v2.keys.other.publicKey] })).toBe(
      false,
    );
    // Either of two roots will do (one being rotated in).
    expect(
      await checks(feed(), {
        kind: "passbundle",
        roots: [v2.keys.other.publicKey, v2.keys.root.publicKey],
      }),
    ).toBe(true);
  });

  it("refuses a certificate made for another use, or changed after the root signed it", async () => {
    const forFeeds = certify(
      "root",
      "test",
      "2026-12-01T00:00:00Z",
      "2027-03-01T00:00:00Z",
      SITE_RULES,
    );
    expect(await checks(feed({ signingKey: forFeeds }), ROOTS)).toBe(false);
    const good = certify("root", "test", "2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z");
    expect(
      await checks(feed({ signingKey: { ...good, end: "2027-12-01T00:00:00Z" } }), ROOTS),
    ).toBe(false);
    expect(
      await checks(
        feed({ signingKey: { ...good, key: v2.keys.other.publicKey }, signer: "other" }),
        ROOTS,
      ),
    ).toBe(false);
  });

  it("refuses a feed signed by another key than the one certified", async () => {
    expect(await checks(feed({ signer: "other" }), ROOTS)).toBe(false);
  });

  it("refuses a feed the root signed itself: a root signs only signing keys", async () => {
    const self = certify("root", "root", "2026-12-01T00:00:00Z", "2027-03-01T00:00:00Z");
    expect(await checks(feed({ signer: "root", signingKey: self }), ROOTS)).toBe(false);
  });

  it("refuses the vectors' refused certificates, carried in a feed", async () => {
    for (const c of v2.refusedCertificates) {
      const signingKey = {
        key: v2.keys[c.key as TestKey].publicKey,
        start: c.start,
        end: c.end,
        signature: c.signature,
      };
      expect(
        await checks(feed({ signer: c.key as TestKey, signingKey }), ROOTS, Date.parse(c.at)),
      ).toBe(false);
    }
  });

  it("takes the vectors' certificate, carried in a feed, at each of its times", async () => {
    for (const c of v2.certificates) {
      const signingKey = {
        key: v2.keys[c.key as TestKey].publicKey,
        start: c.start,
        end: c.end,
        signature: c.signature,
      };
      for (const at of c.takenAt) {
        expect(await checks(feed({ issued: at, signingKey }), ROOTS, Date.parse(at))).toBe(true);
      }
      for (const at of c.refusedAt) {
        expect(await checks(feed({ issued: c.start, signingKey }), ROOTS, Date.parse(at))).toBe(
          false,
        );
      }
    }
  });
});
