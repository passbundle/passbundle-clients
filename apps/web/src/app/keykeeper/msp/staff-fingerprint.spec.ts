import { HybridKeyPair, hybridFingerprintPhrase } from "@bitwarden/key-management";

import { useNodeWebCrypto } from "../webcrypto.spec-util";

import { compareLine, staffPhrase, staffPhrases } from "./staff-fingerprint";

useNodeWebCrypto();

describe("Staff fingerprint phrases", () => {
  it("are 8 words of upstream's phrase over the person's quantum-safe key and account id, as account settings show it", async () => {
    const key = await HybridKeyPair.generate();
    const phrase = await staffPhrase({
      userId: "user-dana",
      keykeeperKemPublicKey: key.publicKeyBase64(),
    });
    // Count the words from the word list, not by splitting the joined phrase: some words
    // (like "drop-down") have a hyphen of their own.
    const words = await hybridFingerprintPhrase("user-dana", key.publicKey);
    expect(words).toHaveLength(8);
    expect(phrase).toBe(words.join("-"));
    // Another account id, the same key: another phrase.
    expect(
      await staffPhrase({ userId: "user-lee", keykeeperKemPublicKey: key.publicKeyBase64() }),
    ).not.toBe(phrase);
  });

  it("are left out when the server gives no quantum-safe key, or one that isn't one", async () => {
    expect(await staffPhrase({ userId: "user-1" })).toBeNull();
    expect(await staffPhrase({ userId: "user-1", keykeeperKemPublicKey: null })).toBeNull();
    expect(await staffPhrase({ userId: "user-1", keykeeperKemPublicKey: "" })).toBeNull();
    // An RSA key (or anything else) isn't one.
    expect(await staffPhrase({ userId: "user-1", keykeeperKemPublicKey: "AAEC" })).toBeNull();
  });

  it("are listed by account id for everyone who has one", async () => {
    const key = await HybridKeyPair.generate();
    const phrases = await staffPhrases([
      { userId: "user-dana", keykeeperKemPublicKey: key.publicKeyBase64() },
      { userId: "user-new", keykeeperKemPublicKey: null },
    ]);
    expect([...phrases.keys()]).toEqual(["user-dana"]);
    const words = await hybridFingerprintPhrase("user-dana", key.publicKey);
    expect(words).toHaveLength(8);
    expect(phrases.get("user-dana")).toBe(words.join("-"));
  });

  it("say what to compare and how, in one line", () => {
    expect(compareLine({ name: "Dana", email: "dana@northwind.test" }, false)).toBe(
      "Ask Dana to read the phrase in Settings, My account. If it's different, remove them from your staff: the key this server gave out for them isn't theirs.",
    );
    expect(compareLine({ name: null, email: "dana@northwind.test" }, false)).toBe(
      "Ask dana@northwind.test to read the phrase in Settings, My account. If it's different, remove them from your staff: the key this server gave out for them isn't theirs.",
    );
    expect(compareLine({ name: "  ", email: "dana@northwind.test" }, false)).toContain(
      "Ask dana@northwind.test",
    );
    expect(compareLine({ name: "Ana", email: "ana@northwind.test" }, true)).toBe(
      "Yours. Your Settings, My account shows the same phrase. If it's different, the key this server gives out for you isn't yours: tell your MSP's other admins.",
    );
  });
});
