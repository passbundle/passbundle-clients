// Keykeeper: the user key's signing key against docs/vectors/recovery-code-v1.json
// (its copy beside this file): both accounts' keys from their user keys and
// ids, the values' hash, every signed challenge made again byte for byte
// (RFC 6979) and checked, every signature that mustn't check, the forms of
// public key the server takes, and a biometric reset's signature, which the
// apps make and the server checks, over the same values' hash.
import { concat, eachThenZero } from "./bytes";
import * as vectors from "./recovery-code-v1.vectors.json";
import {
  NEW_MASTER_PASSWORD_LABEL,
  USER_KEY_PROOF_LABEL,
  USER_KEY_SIGNING_SALT,
  UserKeyProofPurpose,
  biometricPublicKeyFrom,
  kdfSettingsText,
  newMasterPasswordValuesHash,
  registerHash,
  signUserKeyProof,
  signingPublicKeyFrom,
  userKeyProofChecks,
  userKeyProofMessage,
  userKeySigningKey,
  userKeySigningKeyFromSeed,
  userKeySigningSeed,
} from "./user-key-signing";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

const keyNamed = (name: string) => {
  const key = vectors.signingKeys.find((k) => k.name === name);
  if (key == null) {
    throw new Error(`No signing key named ${name}`);
  }
  return key;
};
const ben = keyNamed("Ben's");
const ana = keyNamed("Ana's");

const challengeFor = (purpose: string) => {
  const challenge = vectors.challenges.find((c) => c.purpose === purpose);
  if (challenge == null) {
    throw new Error(`No challenge for ${purpose}`);
  }
  return challenge;
};

describe("the user key's signing key", () => {
  it("uses the vectors' labels", () => {
    expect(USER_KEY_SIGNING_SALT).toBe(vectors.derivation.signingSalt);
    expect(USER_KEY_PROOF_LABEL).toBe(vectors.derivation.proofLabel);
    expect(NEW_MASTER_PASSWORD_LABEL).toBe(vectors.derivation.valuesLabel);
    expect(USER_KEY_SIGNING_SALT).not.toBe(USER_KEY_PROOF_LABEL);
  });

  it.each(vectors.signingKeys)("$name: the seed, d, and the public key", async (key) => {
    const seed = await userKeySigningSeed(hex(key.userKey), key.userId);
    expect(toHex(seed)).toBe(key.okm);

    const fromSeed = await userKeySigningKeyFromSeed(seed);
    expect(toHex(fromSeed.privateKey)).toBe(key.d);
    expect(toB64(fromSeed.publicKey)).toBe(key.publicKey);

    const derived = await userKeySigningKey(hex(key.userKey), key.userId);
    expect(toHex(derived.privateKey)).toBe(key.d);
    expect(toB64(derived.publicKey)).toBe(key.publicKey);
  });

  it("is another key under another account's id", async () => {
    const underAnasId = await userKeySigningKey(hex(ben.userKey), ana.userId);
    expect(toB64(underAnasId.publicKey)).not.toBe(ben.publicKey);
    expect(toB64(underAnasId.publicKey)).not.toBe(ana.publicKey);
  });

  it("reads the seed big-endian, modulo n minus 1, plus 1", async () => {
    // Every seed byte 0xff: 2^448 - 1, well above n, still lands in 1 to n - 1.
    const top = await userKeySigningKeyFromSeed(new Uint8Array(56).fill(0xff));
    expect(top.privateKey).toHaveLength(48);
    expect(top.publicKey).toHaveLength(97);
    // A seed of 0 is d = 1, whose public key is the curve's generator.
    const one = await userKeySigningKeyFromSeed(new Uint8Array(56));
    expect(toHex(one.privateKey)).toBe(`${"00".repeat(47)}01`);
    expect(toHex(one.publicKey)).toBe(
      "04" +
        "aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7" +
        "3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f",
    );
  });

  it("refuses a user key that isn't 64 bytes, an empty id, or a seed that isn't 56 bytes", async () => {
    await expect(userKeySigningSeed(new Uint8Array(32), ben.userId)).rejects.toThrow();
    await expect(userKeySigningSeed(hex(ben.userKey), "")).rejects.toThrow();
    await expect(userKeySigningKeyFromSeed(new Uint8Array(48))).rejects.toThrow();
  });
});

describe("the values' hash", () => {
  it.each(vectors.challenges)("$name", async (challenge) => {
    const hash =
      challenge.values == null
        ? await registerHash(fromB64(ben.publicKey))
        : await newMasterPasswordValuesHash(challenge.values);
    expect(toHex(hash)).toBe(challenge.hash);
  });

  it("is the same for a biometric reset's values as for the user key's reset signature", async () => {
    expect(toHex(await newMasterPasswordValuesHash(vectors.biometric.values))).toBe(
      vectors.biometric.hash,
    );
    expect(vectors.biometric.hash).toBe(challengeFor("without-current").hash);
  });

  it("takes the values in the design's order, each as sent", () => {
    const order = [
      "requestId",
      "masterPasswordHash",
      "key",
      "kdf",
      "recoveryCodeProofHash",
      "recoveryCodeWrap",
      "helperHalfWrap",
      "serverHalf",
      "approvalKey",
      "keyWrap",
    ];
    for (const challenge of vectors.challenges) {
      if (challenge.values != null) {
        expect(Object.keys(challenge.values)).toEqual(order);
      }
    }
  });

  it("hashes what a request doesn't send as empty", async () => {
    const reset = challengeFor("without-current");
    const values = reset.values;
    if (values == null) {
      throw new Error("The reset's challenge has values.");
    }
    expect(values.recoveryCodeProofHash).toBe("");
    expect(values.keyWrap).toBe("");
    const { requestId, masterPasswordHash, key, kdf } = values;
    expect(
      toHex(await newMasterPasswordValuesHash({ requestId, masterPasswordHash, key, kdf })),
    ).toBe(reset.hash);
  });

  it("binds the new recovery code and a helper's new halves", async () => {
    const finishes = vectors.challenges.filter((c) => c.purpose === "finish");
    expect(finishes).toHaveLength(2);
    const [withCode, withHalves] = finishes.map((c) => c.values);
    if (withCode == null || withHalves == null) {
      throw new Error("Each finish has values.");
    }
    expect(withCode.recoveryCodeWrap).not.toBe("");
    expect(withHalves.helperHalfWrap).not.toBe("");
    for (const values of [withCode, withHalves]) {
      const full = toHex(await newMasterPasswordValuesHash(values));
      const without = toHex(
        await newMasterPasswordValuesHash({
          requestId: values.requestId,
          masterPasswordHash: values.masterPasswordHash,
          key: values.key,
          kdf: values.kdf,
        }),
      );
      expect(without).not.toBe(full);
    }
  });

  it("takes the KDF settings as type:iterations:memory:parallelism, memory and parallelism empty for PBKDF2", () => {
    expect(kdfSettingsText({ kdfType: 1, iterations: 6, memory: 64, parallelism: 4 })).toBe(
      challengeFor("finish").values?.kdf,
    );
    expect(kdfSettingsText({ kdfType: 0, iterations: 600000 })).toBe("0:600000::");
    expect(kdfSettingsText({ kdfType: 0, iterations: 600000, memory: 64, parallelism: 4 })).toBe(
      "0:600000::",
    );
    expect(() => kdfSettingsText({ kdfType: 2, iterations: 1 })).toThrow();
    expect(() => kdfSettingsText({ kdfType: 1, iterations: 6, memory: 64 })).toThrow();
    expect(() =>
      kdfSettingsText({ kdfType: 1, iterations: 6.5, memory: 64, parallelism: 4 }),
    ).toThrow();
  });

  it("refuses to register a public key that isn't 97 bytes", async () => {
    await expect(registerHash(fromB64(ben.publicKey).subarray(1))).rejects.toThrow();
  });
});

describe("signed challenges", () => {
  it.each(vectors.challenges)("$name: the message, made again and checked", async (challenge) => {
    const purpose = challenge.purpose as UserKeyProofPurpose;
    const key = keyNamed(challenge.signingKey);
    const message = userKeyProofMessage(
      purpose,
      challenge.userId,
      fromB64(challenge.challenge),
      hex(challenge.hash),
    );
    expect(toHex(message)).toBe(challenge.message);

    const signature = await signUserKeyProof(
      hex(key.d),
      purpose,
      challenge.userId,
      fromB64(challenge.challenge),
      hex(challenge.hash),
    );
    expect(signature).toBe(challenge.signature);

    expect(
      await userKeyProofChecks(
        fromB64(key.publicKey),
        purpose,
        challenge.userId,
        fromB64(challenge.challenge),
        hex(challenge.hash),
        challenge.signature,
      ),
    ).toBe(true);
  });

  it("signs for the three purposes and nothing else", async () => {
    expect(new Set(vectors.challenges.map((c) => c.purpose))).toEqual(
      new Set(["register", "finish", "without-current"]),
    );
    const c = challengeFor("finish");
    expect(() =>
      userKeyProofMessage(
        "restore" as UserKeyProofPurpose,
        c.userId,
        fromB64(c.challenge),
        hex(c.hash),
      ),
    ).toThrow();
    await expect(
      signUserKeyProof(
        hex(ben.d),
        "finish",
        c.userId,
        fromB64(c.challenge).subarray(1),
        hex(c.hash),
      ),
    ).rejects.toThrow();
    await expect(
      signUserKeyProof(
        hex(ben.d),
        "finish",
        c.userId,
        fromB64(c.challenge),
        hex(c.hash).subarray(1),
      ),
    ).rejects.toThrow();
    await expect(
      signUserKeyProof(hex(ben.d), "finish", "", fromB64(c.challenge), hex(c.hash)),
    ).rejects.toThrow();
  });
});

describe("signatures that mustn't check", () => {
  it.each(vectors.signatureRefusals)("$name", async (refusal) => {
    expect(
      await userKeyProofChecks(
        fromB64(keyNamed(refusal.signingKey).publicKey),
        refusal.purpose as UserKeyProofPurpose,
        refusal.userId,
        fromB64(refusal.challenge),
        hex(refusal.hash),
        refusal.signature,
      ),
    ).toBe(false);
  });

  it("nor one that isn't 96 bytes of standard base64, or under a key that isn't 97 bytes", async () => {
    const c = challengeFor("finish");
    const check = (publicKey: Uint8Array, signature: string) =>
      userKeyProofChecks(
        publicKey,
        "finish",
        c.userId,
        fromB64(c.challenge),
        hex(c.hash),
        signature,
      );
    const signature = fromB64(c.signature);
    expect(await check(fromB64(ben.publicKey), c.signature)).toBe(true);
    expect(await check(fromB64(ben.publicKey), toB64(signature.subarray(1)))).toBe(false);
    expect(await check(fromB64(ben.publicKey), `${c.signature} `)).toBe(false);
    expect(
      await check(fromB64(ben.publicKey), c.signature.replace(/\+/g, "-").replace(/\//g, "_")),
    ).toBe(c.signature.replace(/\+/g, "-").replace(/\//g, "_") === c.signature);
    expect(await check(fromB64(ben.publicKey).subarray(1), c.signature)).toBe(false);
    expect(
      await userKeyProofChecks(
        fromB64(ben.publicKey),
        "finish",
        c.userId,
        fromB64(c.challenge).subarray(1),
        hex(c.hash),
        c.signature,
      ),
    ).toBe(false);
  });
});

describe("the forms of public key the server takes", () => {
  it.each(vectors.publicKeyForms.signingKeys)("a signing key: $name", async (form) => {
    expect((await signingPublicKeyFrom(form.value)) != null).toBe(form.valid);
  });

  it.each(vectors.publicKeyForms.biometricKeys)("a biometric key: $name", async (form) => {
    expect((await biometricPublicKeyFrom(form.value)) != null).toBe(form.valid);
  });

  it("gives the key's bytes back", async () => {
    expect(toB64((await signingPublicKeyFrom(ben.publicKey)) ?? new Uint8Array(0))).toBe(
      ben.publicKey,
    );
    expect(await biometricPublicKeyFrom(ben.publicKey)).toBeNull();
    expect(await signingPublicKeyFrom(vectors.biometric.publicKey)).toBeNull();
  });
});

describe("a biometric reset's signature (the apps make it, the server checks it)", () => {
  const { biometric } = vectors;
  type Signed = { userId: string; deviceId: string; challenge: string; hash: string };

  /** The label, the account's id, and the device's identifier, each followed by a zero byte, then the challenge and the values' hash. */
  const messageOf = (signed: Signed) =>
    concat(
      eachThenZero([vectors.derivation.biometricLabel, signed.userId, signed.deviceId]),
      fromB64(signed.challenge),
      hex(signed.hash),
    );

  /** ECDSA P-256 with SHA-256, r then s, under the vectors' biometric key, by WebCrypto. */
  async function checks(signed: Signed, signature: string): Promise<boolean> {
    const point = await biometricPublicKeyFrom(biometric.publicKey);
    if (point == null) {
      throw new Error("The biometric key is one the server takes.");
    }
    const ecdsa = { name: "ECDSA", namedCurve: "P-256" };
    const subtle = globalThis.crypto.subtle;
    const key = await subtle.importKey("raw", point, ecdsa, false, ["verify"]);
    return subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      fromB64(signature),
      messageOf(signed),
    );
  }

  it("checks over its label, account, device, challenge, and values", async () => {
    expect(toHex(messageOf(biometric))).toBe(biometric.message);
    expect(await checks(biometric, biometric.signature)).toBe(true);
  });

  it.each(biometric.refusals)("mustn't check $name", async (refusal) => {
    expect(await checks(refusal, refusal.signature)).toBe(false);
  });

  it("is over a message the signing key never signs: the labels differ", () => {
    expect(vectors.derivation.biometricLabel).not.toBe(USER_KEY_PROOF_LABEL);
    for (const challenge of vectors.challenges) {
      expect(challenge.message.startsWith(toHex(eachThenZero([USER_KEY_PROOF_LABEL])))).toBe(true);
    }
  });
});
