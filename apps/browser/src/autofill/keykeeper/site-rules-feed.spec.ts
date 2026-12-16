/**
 * @jest-environment node
 */
// Node's environment, not jsdom's: one set of globals, as in the extension.
// What a feed says is checked against the v1 vectors (docs/vectors/site-rules-v1.json),
// whose Ed25519 signatures the extension no longer reads; a feed's composite
// signature against the v2 vectors (docs/vectors/signed-releases-v2.json, and
// site-rules-signature.spec.ts).
import { webcrypto } from "node:crypto";

import v2 from "./signed-releases-v2.vectors.json";
import {
  checkManifest,
  type Checked,
  readManifest,
  readRules,
  rulesForPage,
  type SiteRules,
} from "./site-rules-feed";
import { PASSBUNDLE_SITE_RULES_KEYS } from "./site-rules-keys";
import vectors from "./site-rules-v1.vectors.json";

const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const utf8 = (text: string) => new TextEncoder().encode(text);

type Case = {
  name: string;
  manifest: string;
  signature: string;
  rules?: string;
  keys?: string[];
  lastSequence?: number;
  now?: string;
  taken?: SiteRules;
  refused?: string;
};

/**
 * Reads what a vector's feed says as the extension does, once its signature
 * checked out: the manifest first, then the rules file it names.
 */
async function read(c: Case): Promise<Checked<SiteRules>> {
  const now = Date.parse(c.now ?? vectors.now);
  const manifest = readManifest(utf8(c.manifest), c.lastSequence ?? null, now);
  if (!manifest.ok) {
    return { ok: false, refused: manifest.refused };
  }
  if (c.rules == null) {
    throw new Error(`${c.name}: the manifest checked out, but the vector has no rules file`);
  }
  return readRules(utf8(c.rules), manifest.value, now, subtle);
}

describe("site rules feed (docs/vectors/site-rules-v1.json)", () => {
  it("has every case the design asks for", () => {
    const refusals = new Set((vectors.cases as Case[]).map((c) => c.refused).filter(Boolean));
    expect([...refusals].sort()).toEqual(
      ["expired", "hash", "lifetime", "malformed", "rollback", "signature"].sort(),
    );
    expect(vectors.key.testOnly).toBe(true);
    expect(vectors.otherKey.testOnly).toBe(true);
  });

  // The cases about the v1 Ed25519 signature are the v2 vectors' now.
  const cases = (vectors.cases as Case[]).filter((c) => c.refused !== "signature");

  it.each(cases.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
    const result = await read(c);
    if (c.refused) {
      expect(result).toEqual({ ok: false, refused: c.refused });
    } else {
      expect(result).toEqual({ ok: true, value: c.taken });
    }
  });

  it("never trusts the vectors' test keys in the key list a build ships", () => {
    for (const k of Object.values(v2.keys)) {
      expect(PASSBUNDLE_SITE_RULES_KEYS).not.toContain(k.publicKey);
    }
    // Empty until the owner adds PassBundle's root (DESIGN.md, "Fill rules for everyone", Decisions, 5).
    expect(PASSBUNDLE_SITE_RULES_KEYS).toEqual([]);
  });

  it("checks the signature first: a v2 vector's feed signed for it is read, and changed ones aren't", async () => {
    const feed = v2.signed.find((s) => s.use === "siteRules" && s.rules != null)!;
    const now = Date.parse("2026-12-15T00:00:00Z");
    const trust = { kind: "operator" as const, key: v2.keys.test.publicKey };
    const manifest = await checkManifest(
      utf8(feed.manifest),
      feed.signature,
      trust,
      null,
      now,
      subtle,
    );
    expect(manifest.ok).toBe(true);
    const rules = await readRules(utf8(feed.rules.text), manifest.value, now, subtle);
    expect(rules.ok).toBe(true);
    for (const r of v2.refused.filter((r) => r.use === "siteRules")) {
      expect(
        await checkManifest(
          utf8(r.manifest),
          r.signature,
          { kind: "operator", key: v2.keys[r.key as keyof typeof v2.keys].publicKey },
          null,
          now,
          subtle,
        ),
      ).toEqual({ ok: false, refused: "signature" });
    }
  });

  describe("a kept copy, for one page", () => {
    const good = (vectors.cases as Case[]).find((c) => c.name === "as signed")!.taken!;
    const at = (time: string) => Date.parse(time);

    it("has the host's rules for every page, and a path's rules on that page only", () => {
      expect(
        rulesForPage(good, "login.example.test", "/anything", at(vectors.now)).map((r) => r.id),
      ).toEqual(["login-shadow"]);
      expect(
        rulesForPage(good, "bank.example.test", "/sign-in", at(vectors.now)).map((r) => r.id),
      ).toEqual(["bank-sign-in"]);
      expect(rulesForPage(good, "bank.example.test", "/sign-in///", at(vectors.now))).toHaveLength(
        1,
      );
      expect(rulesForPage(good, "bank.example.test", "/sign-in/more", at(vectors.now))).toEqual([]);
      expect(rulesForPage(good, "bank.example.test", "/", at(vectors.now))).toEqual([]);
      expect(rulesForPage(good, "elsewhere.example.test", "/", at(vectors.now))).toEqual([]);
      // Hosts are matched exactly, a port included.
      expect(rulesForPage(good, "login.example.test:8443", "/", at(vectors.now))).toEqual([]);
    });

    it("has none once the copy expires, and drops a rule once it's past 90 days", () => {
      expect(rulesForPage(good, "login.example.test", "/", at("2026-12-02T00:00:00Z"))).toEqual([]);
      // The bank's rule was verified on October 1: past 90 days on December 30. A
      // copy with a later expiry (another feed) still drops it then.
      const later = { ...good, expires: "2027-01-10T00:00:00Z" };
      expect(
        rulesForPage(later, "bank.example.test", "/sign-in", at("2026-12-30T00:00:00Z")),
      ).toHaveLength(1);
      expect(
        rulesForPage(later, "bank.example.test", "/sign-in", at("2026-12-30T00:00:01Z")),
      ).toEqual([]);
    });

    it("doesn't take a host named like one of Object's own properties", () => {
      expect(rulesForPage(good, "constructor", "/", at(vectors.now))).toEqual([]);
      expect(rulesForPage(good, "__proto__", "/", at(vectors.now))).toEqual([]);
    });
  });
});
