// Keykeeper: the web clients open wraps that Go's own crypto/hpke made, with
// its own random encapsulation (the meta repo's docs/vectors/check-hybrid,
// `fresh`). Tier 1 makes new ones on each run and runs this with
// KK_HYBRID_FRESH naming the file, and fails if this is skipped; elsewhere
// there's no file, and it's skipped.
import { readFileSync } from "fs";

import { HybridKeyPair, HybridPurpose } from "./hybrid";

const path = process.env.KK_HYBRID_FRESH;
const describeWithFile = path ? describe : describe.skip;

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

interface FreshWrap {
  name: string;
  purpose: number;
  seed: string;
  publicKey: string;
  context: string[];
  key: string;
  wrap: string;
}

describeWithFile("the hybrid wrap, against Go's new wraps", () => {
  it("opens each one", async () => {
    const { wraps } = JSON.parse(readFileSync(path as string, "utf8")) as { wraps: FreshWrap[] };
    expect(wraps.length).toBeGreaterThan(0);
    for (const w of wraps) {
      const key = await HybridKeyPair.fromSeed(hex(w.seed));
      expect(key.publicKeyBase64()).toBe(w.publicKey);
      const opened = await key.open(w.wrap, w.purpose as HybridPurpose, w.context);
      expect({ name: w.name, key: toHex(opened) }).toEqual({ name: w.name, key: w.key });
    }
  });
});
