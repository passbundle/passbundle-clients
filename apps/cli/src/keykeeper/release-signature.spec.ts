// Keykeeper: the composite signature check `passbundle update` uses
// (release-signature.ts), against every vector in the meta repo's
// docs/vectors/signed-releases-v2.json (this folder's copy is checked against
// it in tier 1): made by Go's crypto/mldsa and crypto/ecdsa there, checked by
// Node's there and here.

import { readFileSync } from "fs";
import { resolve } from "path";

import { CLI_BRAND } from "./brand";
import {
  checkComposite,
  checkCompositeFile,
  COMPOSITE_LABEL,
  COMPOSITE_PREFIX,
  compositeKey,
  CompositeRefusal,
  isStrictDer,
  MAX_SIGNATURE_FILE,
  mPrime,
  signatureFromFile,
  SIGNATURE_CONTEXTS,
} from "./release-signature";
import * as vectors from "./signed-releases-v2.vectors.json";

type Use = keyof typeof SIGNATURE_CONTEXTS;
type KeyName = keyof typeof vectors.keys;

const utf8 = (text: string) => Buffer.from(text, "utf8");
const key = (name: string) => compositeKey(vectors.keys[name as KeyName].publicKey);
const USES = Object.keys(SIGNATURE_CONTEXTS) as Use[];

describe("composite release signatures (docs/vectors/signed-releases-v2.json)", () => {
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
    (_, s) => {
      const k = key(s.key);
      const use = s.use as Use;
      expect(mPrime(SIGNATURE_CONTEXTS[use], utf8(s.manifest)).toString("hex")).toBe(s.mPrime);
      expect(
        checkCompositeFile(k, SIGNATURE_CONTEXTS[use], utf8(s.manifest), s.signature),
      ).toBeNull();
      for (const other of USES.filter((u) => u !== use)) {
        expect(
          checkCompositeFile(k, SIGNATURE_CONTEXTS[other], utf8(s.manifest), s.signature),
        ).toBe("both");
      }
    },
  );

  it.each(vectors.refused.map((r) => [r.name, r] as const))("refuses %s", (_, r) => {
    expect(
      checkCompositeFile(
        key(r.key),
        SIGNATURE_CONTEXTS[r.use as Use],
        utf8(r.manifest),
        r.signature,
      ),
    ).toBe(r.why as CompositeRefusal);
  });

  it("has a refusal for each half, the form, and every other use's ctx, for the tool's releases", () => {
    const ours = vectors.refused.filter((r) => r.use === "cli");
    expect(new Set(ours.map((r) => r.why))).toEqual(new Set(["form", "mldsa", "ecdsa", "both"]));
    for (const use of USES.filter((u) => u !== "cli")) {
      expect(ours.some((r) => r.name.includes(`(${SIGNATURE_CONTEXTS[use]})`))).toBe(true);
    }
  });

  it("checks a root's signature over a signing key as any other use's", () => {
    for (const c of vectors.certificates) {
      const signed = Buffer.from(c.signed, "hex");
      const signature = signatureFromFile(c.signature);
      expect(
        checkComposite(key(c.root), SIGNATURE_CONTEXTS.signingKey, signed, signature),
      ).toBeNull();
      expect(checkComposite(key(c.root), SIGNATURE_CONTEXTS.cli, signed, signature)).toBe("both");
    }
  });
});

describe("composite keys", () => {
  const bytes = () => Buffer.from(vectors.keys.test.publicKey, "base64");

  it("refuses a key of another length, a compressed or off-curve point, and loose base64", () => {
    expect(compositeKey(bytes().subarray(1).toString("base64"))).toBeNull();
    expect(compositeKey(Buffer.concat([bytes(), Buffer.from([0])]).toString("base64"))).toBeNull();
    const compressed = bytes();
    compressed[2592] = 0x02;
    expect(compositeKey(compressed.toString("base64"))).toBeNull();
    const offCurve = bytes();
    offCurve[offCurve.length - 1] ^= 1;
    expect(compositeKey(offCurve.toString("base64"))).toBeNull();
    expect(compositeKey(` ${vectors.keys.test.publicKey}`)).toBeNull();
    expect(compositeKey(vectors.keys.test.publicKey.replace(/=+$/, ""))).toBeNull();
    expect(compositeKey("")).toBeNull();
    expect(compositeKey(undefined as unknown as string)).toBeNull();
  });

  it("never takes a signature with another key, even the root's", () => {
    const s = vectors.signed.find((v) => v.use === "cli");
    for (const name of ["root", "other"]) {
      expect(
        checkCompositeFile(key(name), SIGNATURE_CONTEXTS.cli, utf8(s.manifest), s.signature),
      ).toBe("both");
    }
  });
});

describe("signature files", () => {
  it("are strict base64, with white space around them allowed", () => {
    expect(signatureFromFile(" AAEC\r\n")).toEqual(Buffer.from([0, 1, 2]));
    expect(signatureFromFile("\tAAEC\f")).toEqual(Buffer.from([0, 1, 2]));
    for (const bad of ["AA EC", "AAE", "AAF=", "AA-C", "AA\nEC", "\vAAEC", "AAEC\u00a0"]) {
      expect(signatureFromFile(bad)).toBeNull();
    }
    expect(signatureFromFile("A".repeat(MAX_SIGNATURE_FILE + 4))).toBeNull();
  });

  it("refuse an ECDSA half that isn't exactly DER", () => {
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
});

describe("the keys a build trusts", () => {
  const vectorKeys = Object.values(vectors.keys).map((k) => k.publicKey);

  it("are never the vectors' test keys, so only these tests take what those keys signed", () => {
    const brand = JSON.parse(
      readFileSync(resolve(__dirname, "../../../../brand/brand.json"), "utf8"),
    );
    const keys: string[] = brand.cli.releaseKeys;
    for (const k of [...keys, ...CLI_BRAND.releaseKeys]) {
      expect(vectorKeys).not.toContain(k);
      expect(compositeKey(k)).not.toBeNull();
    }
    const s = vectors.signed.find((v) => v.use === "cli");
    for (const k of keys) {
      expect(
        checkCompositeFile(compositeKey(k), SIGNATURE_CONTEXTS.cli, utf8(s.manifest), s.signature),
      ).toBe("both");
    }
  });
});
