/**
 * @jest-environment node
 */
// Keykeeper: the composite signature check for the site rules feed
// (composite-signature.ts), against every vector in the meta repo's
// docs/vectors/signed-releases-v2.json (this folder's copy is checked against
// it in tier 1): made by Go's crypto/mldsa and crypto/ecdsa there, checked by
// Node's there, and by noble's here. Node's environment, as
// site-rules-signature.spec.ts has it: one set of globals, as in the
// extension.
import { webcrypto } from "node:crypto";

import {
  certificateMessage,
  checkCertificate,
  checkComposite,
  checkCompositeFile,
  COMPOSITE_LABEL,
  COMPOSITE_PREFIX,
  compositePublicKey,
  compositeSignatureBytes,
  CompositeRefusal,
  ecdsaHalfChecks,
  isStrictDer,
  MAX_COMPOSITE_SIGNATURE_FILE,
  mldsaHalfChecks,
  mPrime,
  parseSigningTime,
  SIGNATURE_CONTEXTS,
} from "./composite-signature";
import vectors from "./signed-releases-v2.vectors.json";

type Use = keyof typeof SIGNATURE_CONTEXTS;
type KeyName = keyof typeof vectors.keys;

const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const utf8 = (text: string) => new TextEncoder().encode(text);
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const key = (name: string) => compositePublicKey(vectors.keys[name as KeyName].publicKey);
const time = (text: string) => parseSigningTime(text);
const USES = Object.keys(SIGNATURE_CONTEXTS) as Use[];

describe("composite signatures (docs/vectors/signed-releases-v2.json)", () => {
  it("uses RFC 10073's prefix and label, and each use's ctx", () => {
    expect(COMPOSITE_PREFIX).toBe(vectors.prefix);
    expect(COMPOSITE_LABEL).toBe(vectors.label);
    expect({ ...SIGNATURE_CONTEXTS }).toEqual(vectors.contexts);
  });

  it("reads every key", () => {
    for (const name of Object.keys(vectors.keys)) {
      expect(key(name)).not.toBeNull();
    }
  });

  it.each(vectors.signed.map((s) => [s.name, s] as const))(
    "takes %s for its use, and no other",
    async (_, s) => {
      const k = key(s.key);
      const ctx = SIGNATURE_CONTEXTS[s.use as Use];
      expect(hex(await mPrime(ctx, utf8(s.manifest), subtle))).toBe(s.mPrime);
      expect(await checkCompositeFile(k, ctx, utf8(s.manifest), s.signature, subtle)).toBeNull();
      for (const other of USES.filter((u) => u !== s.use)) {
        expect(
          await checkCompositeFile(
            k,
            SIGNATURE_CONTEXTS[other],
            utf8(s.manifest),
            s.signature,
            subtle,
          ),
        ).toBe("both");
      }
    },
  );

  it.each(vectors.refused.map((r) => [r.name, r] as const))("refuses %s", async (_, r) => {
    expect(
      await checkCompositeFile(
        key(r.key),
        SIGNATURE_CONTEXTS[r.use as Use],
        utf8(r.manifest),
        r.signature,
        subtle,
      ),
    ).toBe(r.why as CompositeRefusal);
  });

  it("has a refusal for each half, the form, and every other use's ctx, for the feed", () => {
    const ours = vectors.refused.filter((r) => r.use === "siteRules");
    expect(new Set(ours.map((r) => r.why))).toEqual(new Set(["form", "mldsa", "ecdsa", "both"]));
    for (const use of USES.filter((u) => u !== "siteRules")) {
      expect(ours.some((r) => r.name.includes(`(${SIGNATURE_CONTEXTS[use]})`))).toBe(true);
    }
  });

  it("takes the feed's rules file only by the hash its signed manifest names", async () => {
    const feed = vectors.signed.find((s) => s.use === "siteRules" && s.rules != null);
    const named = JSON.parse(feed.manifest).maps.forms.v1;
    const digest = hex(new Uint8Array(await subtle.digest("SHA-256", utf8(feed.rules.text))));
    expect(named.sha256).toBe(digest);
    expect(feed.rules.name).toBe(`forms-${digest.slice(0, 16)}.json`);
  });
});

describe("each half on its own", () => {
  const halves = async (c: { use: string; manifest: string; signature: string }) => {
    const raw = compositeSignatureBytes(c.signature);
    const m = await mPrime(SIGNATURE_CONTEXTS[c.use as Use], utf8(c.manifest), subtle);
    return { m, ml: raw.subarray(0, 4627), der: raw.subarray(4627) };
  };

  it.each(vectors.signed.map((s) => [s.name, s] as const))(
    "both halves of %s check",
    async (_, s) => {
      const { m, ml, der } = await halves(s);
      expect(await mldsaHalfChecks(key(s.key), m, ml)).toBe(true);
      expect(await ecdsaHalfChecks(key(s.key), m, der)).toBe(true);
    },
  );

  it("refuses an ML-DSA half made with the use's ctx in place of RFC 10073's label, and takes its ECDSA half", async () => {
    const cases = vectors.refused.filter((r) => r.name.includes("in place of RFC 10073's label"));
    expect(cases).toHaveLength(4);
    for (const r of cases) {
      const { m, ml, der } = await halves(r);
      expect(await mldsaHalfChecks(key(r.key), m, ml)).toBe(false);
      expect(await ecdsaHalfChecks(key(r.key), m, der)).toBe(true);
    }
  });
});

describe("a root's signature over a signing key", () => {
  it.each(vectors.certificates.map((c) => [c.name, c] as const))(
    "takes %s only within its dates, and gives that key",
    async (_, c) => {
      const signature = compositeSignatureBytes(c.signature);
      expect(hex(certificateMessage(key(c.key), c.start, c.end))).toBe(c.signed);
      for (const at of c.takenAt) {
        expect(
          await checkCertificate(
            key(c.root),
            key(c.key),
            c.start,
            c.end,
            signature,
            time(at),
            subtle,
          ),
        ).toBeNull();
      }
      for (const at of c.refusedAt) {
        expect(
          await checkCertificate(
            key(c.root),
            key(c.key),
            c.start,
            c.end,
            signature,
            time(at),
            subtle,
          ),
        ).toBe("outside");
      }
      // What the certified key signed, it signed.
      for (const s of vectors.signed.filter((v) => v.key === c.key && v.use === "siteRules")) {
        expect(
          await checkCompositeFile(
            key(c.key),
            SIGNATURE_CONTEXTS.siteRules,
            utf8(s.manifest),
            s.signature,
            subtle,
          ),
        ).toBeNull();
      }
    },
  );

  it.each(vectors.refusedCertificates.map((c) => [c.name, c] as const))(
    "refuses %s",
    async (_, c) => {
      expect(
        await checkCertificate(
          key(c.root),
          key(c.key),
          c.start,
          c.end,
          compositeSignatureBytes(c.signature),
          time(c.at),
          subtle,
        ),
      ).toBe(c.why);
    },
  );
});

describe("keys, signature files, and times", () => {
  const bytes = () => Buffer.from(vectors.keys.test.publicKey, "base64");

  it("refuses a key of another length, a compressed point, and loose base64", () => {
    expect(compositePublicKey(bytes().subarray(1).toString("base64"))).toBeNull();
    const compressed = bytes();
    compressed[2592] = 0x02;
    expect(compositePublicKey(compressed.toString("base64"))).toBeNull();
    expect(compositePublicKey(` ${vectors.keys.test.publicKey}`)).toBeNull();
    expect(compositePublicKey(vectors.keys.test.publicKey.replace(/=+$/, ""))).toBeNull();
    expect(compositePublicKey("")).toBeNull();
  });

  it("refuses every signature with a key whose point isn't on the curve", async () => {
    const s = vectors.signed.find((v) => v.use === "siteRules");
    const offCurve = new Uint8Array(bytes());
    offCurve[offCurve.length - 1] ^= 1;
    expect(
      await checkCompositeFile(
        offCurve,
        SIGNATURE_CONTEXTS.siteRules,
        utf8(s.manifest),
        s.signature,
        subtle,
      ),
    ).toBe("ecdsa");
  });

  it("reads signature files as strict base64, with white space around them allowed", () => {
    expect(compositeSignatureBytes(" AAEC\r\n")).toEqual(new Uint8Array([0, 1, 2]));
    expect(compositeSignatureBytes("\tAAEC\f")).toEqual(new Uint8Array([0, 1, 2]));
    for (const bad of ["AA EC", "AAE", "AAF=", "AA-C", "AA\nEC", "\vAAEC", "AAEC\u00a0"]) {
      expect(compositeSignatureBytes(bad)).toBeNull();
    }
    expect(compositeSignatureBytes("A".repeat(MAX_COMPOSITE_SIGNATURE_FILE + 4))).toBeNull();
  });

  it("refuses an ECDSA half that isn't exactly DER", () => {
    const der = (...b: number[]) => new Uint8Array(b);
    expect(isStrictDer(der(0x30, 6, 2, 1, 5, 2, 1, 7))).toBe(true);
    expect(isStrictDer(der(0x30, 7, 2, 2, 0, 0x80, 2, 1, 7))).toBe(true);
    expect(isStrictDer(der(0x30, 7, 2, 2, 0, 0x7f, 2, 1, 7))).toBe(false);
    expect(isStrictDer(der(0x30, 6, 2, 1, 0x85, 2, 1, 7))).toBe(false);
    expect(isStrictDer(der(0x30, 6, 2, 1, 5, 2, 1, 7, 0))).toBe(false);
    expect(isStrictDer(der(0x30, 0x81, 6, 2, 1, 5, 2, 1, 7))).toBe(false);
    expect(isStrictDer(der(0x30, 7, 2, 1, 5, 2, 1, 7))).toBe(false);
    expect(isStrictDer(der(0x31, 6, 2, 1, 5, 2, 1, 7))).toBe(false);
    expect(isStrictDer(der(0x30, 4, 2, 0, 2, 0))).toBe(false);
    expect(isStrictDer(der())).toBe(false);
  });

  it("reads a signing key's dates only as RFC 3339 in UTC, whole seconds", () => {
    expect(parseSigningTime("1970-01-01T00:00:00Z")).toBe(0);
    expect(parseSigningTime("2026-12-06T00:00:00Z")).toBe(1796515200);
    expect(parseSigningTime("2028-02-29T23:59:59Z")).toBe(1835481599);
    expect(parseSigningTime("2000-03-01T00:00:00Z")).toBe(951868800);
    for (const bad of [
      "2027-02-29T00:00:00Z",
      "2100-02-29T00:00:00Z",
      "2026-04-31T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-00-01T00:00:00Z",
      "2026-12-00T00:00:00Z",
      "2026-12-06T24:00:00Z",
      "2026-12-06T00:60:00Z",
      "2026-12-06T00:00:60Z",
      "2026-12-06T00:00:00.000Z",
      "2026-12-06T00:00:00+00:00",
      "2026-12-06t00:00:00Z",
      "2026-12-06 00:00:00Z",
      "2026-12-6T00:00:00Z",
      "+2026-12-06T00:00:00Z",
      "\uff12026-12-06T00:00:00Z",
      "2026-12-06T00:00:00Z\n",
    ]) {
      expect(parseSigningTime(bad)).toBeNull();
    }
  });

  it("checks signatures with an M' of the given ctx", async () => {
    const s = vectors.signed[0];
    const k = key(s.key);
    const signature = compositeSignatureBytes(s.signature);
    expect(
      await checkComposite(
        k,
        SIGNATURE_CONTEXTS[s.use as Use],
        utf8(s.manifest),
        signature,
        subtle,
      ),
    ).toBeNull();
    expect(await checkComposite(k, "", utf8(s.manifest), signature, subtle)).toBe("both");
  });
});
