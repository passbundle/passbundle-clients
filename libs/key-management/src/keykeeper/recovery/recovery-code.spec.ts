// Keykeeper: the recovery code against docs/vectors/recovery-code-v1.json,
// copied beside this file (tier 1 checks the copy is the meta repo's): each
// code's words from fixed random bytes, every typed form read back or refused
// where the vectors say, each step from the words to what the server keeps,
// the wraps made and opened (and refused with another key), the server's
// forms, the device's own check of a new code, and the hash the server keeps
// of a two-step recovery code. The signing key's vectors are
// user-key-signing.spec.ts's.
import { EFFLongWordList } from "@bitwarden/common/platform/misc/wordlist";

import { concat, eachThenZero, sha256 } from "./bytes";
import {
  RECOVERY_CODE_LIMIT,
  RECOVERY_CODE_SALT,
  RECOVERY_CODE_WORD_COUNT,
  RECOVERY_PROOF_INFO,
  RECOVERY_WRAP_INFO,
  RecoveryCodeCheckError,
  isRecoveryProofForm,
  isRecoveryWrapForm,
  isTwoStepRecoveryCode,
  makeRecoveryCode,
  newRecoveryCodeWords,
  openRecoveryWrap,
  readRecoveryCode,
  recoveryCodeSecrets,
  recoveryProof,
  recoveryProofHash,
  wrapUserKey,
} from "./recovery-code";
import * as vectors from "./recovery-code-v1.vectors.json";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const utf8 = (s: string) => new TextEncoder().encode(s);

const subtle = () => globalThis.crypto.subtle;

async function hmac(key: Uint8Array, ...parts: Uint8Array[]): Promise<Uint8Array> {
  const imported = await subtle().importKey(
    "raw",
    new Uint8Array(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return new Uint8Array(await subtle().sign("HMAC", imported, data));
}

/** HKDF-Expand (RFC 5869) by hand, to check the vectors' prk leads to the module's outputs. */
async function expand(prk: Uint8Array, info: string, length: number): Promise<string> {
  let t: Uint8Array = new Uint8Array(0);
  let out = "";
  for (let i = 1; out.length < 2 * length; i++) {
    t = await hmac(prk, t, utf8(info), new Uint8Array([i]));
    out += toHex(t);
  }
  return out.slice(0, 2 * length);
}

/** A type 2 string made by hand, for wraps the module itself won't make. */
async function type2(key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array): Promise<string> {
  const cbc = await subtle().importKey(
    "raw",
    new Uint8Array(key.subarray(0, 32)),
    "AES-CBC",
    false,
    ["encrypt"],
  );
  const data = new Uint8Array(
    await subtle().encrypt(
      { name: "AES-CBC", iv: new Uint8Array(iv) },
      cbc,
      new Uint8Array(plaintext),
    ),
  );
  const mac = await hmac(key.subarray(32), iv, data);
  return `2.${toB64(iv)}|${toB64(data)}|${toB64(mac)}`;
}

/** Random bytes served in order from fixed ones, counting what was read. */
function fixedRandom(...chunks: Uint8Array[]) {
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  let read = 0;
  return {
    random: (length: number) => {
      if (read + length > bytes.length) {
        throw new Error("The fixed random bytes ran out.");
      }
      const out = bytes.slice(read, read + length);
      read += length;
      return out;
    },
    read: () => read,
  };
}

const codeNamed = (name: string) => {
  const code = vectors.codes.find((c) => c.name === name);
  if (code == null) {
    throw new Error(`No code named ${name}`);
  }
  return code;
};

afterEach(() => {
  jest.restoreAllMocks();
});

describe("the recovery code's vectors", () => {
  it("are version 1, with this module's list, counts, and labels", () => {
    expect(vectors.version).toBe(1);
    expect(vectors.wordList.words).toBe(7776);
    expect(EFFLongWordList).toHaveLength(vectors.wordList.words);
    expect(new Set(EFFLongWordList).size).toBe(vectors.wordList.words);
    expect(RECOVERY_CODE_WORD_COUNT).toBe(vectors.wordList.perCode);
    expect(RECOVERY_CODE_LIMIT).toBe(vectors.wordList.limit);
    expect(RECOVERY_CODE_SALT).toBe(vectors.derivation.salt);
    expect(RECOVERY_PROOF_INFO).toBe(vectors.derivation.proofInfo);
    expect(RECOVERY_WRAP_INFO).toBe(vectors.derivation.wrapInfo);
    expect(vectors.derivation.proofBytes).toBe(32);
    expect(vectors.derivation.wrapKeyBytes).toBe(64);
  });

  it("every word on the list is lowercase ASCII letters, with a hyphen only between letters, so every code reads back as itself", () => {
    for (const word of EFFLongWordList) {
      expect(word).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
    expect(EFFLongWordList.filter((w) => w.includes("-")).sort()).toEqual([
      "drop-down",
      "felt-tip",
      "t-shirt",
      "yo-yo",
    ]);
  });
});

describe("a new code's words", () => {
  it.each(vectors.generation)("$name", (generation) => {
    const randomness = hex(generation.randomness);
    const fixed = fixedRandom(randomness);

    const words = newRecoveryCodeWords(fixed.random);

    expect(words).toEqual(generation.words);
    expect(words.join(" ")).toBe(generation.code);
    // Each 2 bytes is one take, read in order, and nothing past the 12th word.
    expect(fixed.read()).toBe(2 * generation.takes.length);
    generation.takes.forEach((take, i) => {
      expect(take.value).toBe((randomness[2 * i] << 8) | randomness[2 * i + 1]);
      expect(take.accepted).toBe(take.value < RECOVERY_CODE_LIMIT);
      expect(take.index).toBe(take.accepted ? take.value % 7776 : null);
    });
    expect(
      generation.takes.filter((t) => t.accepted).map((t) => EFFLongWordList[t.index as number]),
    ).toEqual(generation.words);
  });

  it("drops a value of 62,208 or more and reads the next 2 bytes", () => {
    const dropped = vectors.generation.filter((g) => g.takes.some((t) => !t.accepted));
    expect(dropped.length).toBeGreaterThan(0);
    for (const generation of dropped) {
      expect(newRecoveryCodeWords(fixedRandom(hex(generation.randomness)).random)).toEqual(
        generation.words,
      );
    }
    // 62,207 is the last value taken: the word at 62,207 mod 7,776.
    const lastTaken = fixedRandom(new Uint8Array(24).fill(0xf2).map((b, i) => (i % 2 ? 0xff : b)));
    expect(newRecoveryCodeWords(lastTaken.random)).toEqual(
      Array(12).fill(EFFLongWordList[62207 % 7776]),
    );
  });

  it("refuses a random source that gives fewer bytes than it asked", () => {
    expect(() => newRecoveryCodeWords(() => new Uint8Array(2))).toThrow();
  });

  it("comes from the OS's random source by default: 12 words on the list", () => {
    const words = newRecoveryCodeWords();
    expect(words).toHaveLength(12);
    for (const word of words) {
      expect(EFFLongWordList).toContain(word);
    }
  });
});

describe("a typed recovery code", () => {
  it.each(vectors.typed)("$name", (typedCase) => {
    // What the vectors say besides the name and the text: the canonical text,
    // or where it's refused (with the word's position or the count).
    const expected: Record<string, unknown> = { ...typedCase };
    delete expected.name;
    delete expected.typed;
    expect(readRecoveryCode(typedCase.typed)).toEqual(expected);
  });

  it.each(vectors.twoStep.codes)("recognizes a two-step recovery code $name", (code) => {
    expect(isTwoStepRecoveryCode(code.typed)).toBe(true);
    expect(readRecoveryCode(code.typed)).toEqual({ refusedAt: "two-step code" });
  });

  it("recognizes another two-step recovery code", () => {
    expect(readRecoveryCode(vectors.twoStep.other.typed)).toEqual({ refusedAt: "two-step code" });
  });

  it.each(vectors.twoStep.refused)("doesn't take a two-step code with $name for one", (code) => {
    expect(isTwoStepRecoveryCode(code.typed)).toBe(false);
    expect(readRecoveryCode(code.typed)).not.toEqual({ refusedAt: "two-step code" });
  });
});

describe("the hash the server keeps of a two-step recovery code", () => {
  /** `h1.` and the SHA-256 of the label, a zero byte, and the code without its separators, in lowercase. */
  const stored = async (canonical: string) =>
    `h1.${toB64(
      await sha256(concat(eachThenZero([vectors.derivation.twoStepLabel]), utf8(canonical))),
    )}`;
  const canonicalOf = (typed: string) => typed.replace(/[ \t\n\r-]/g, "").toLowerCase();

  it.each(vectors.twoStep.codes)("$name", async (code) => {
    expect(canonicalOf(code.typed)).toBe(code.canonical);
    expect(await stored(code.canonical)).toBe(code.stored);
  });

  it("is another for another code", async () => {
    const { other, codes } = vectors.twoStep;
    expect(await stored(canonicalOf(other.typed))).toBe(other.stored);
    expect(other.stored).not.toBe(codes[0].stored);
  });
});

describe("from the words to what's kept", () => {
  it.each(vectors.codes)("$name", async (code) => {
    expect(readRecoveryCode(code.code)).toEqual({ canonical: code.canonical });
    expect(toHex(utf8(code.canonical))).toBe(code.ikm);

    const secrets = await recoveryCodeSecrets(code.canonical);

    expect(toB64(secrets.proof)).toBe(code.proof);
    expect(toHex(secrets.wrapKey)).toBe(code.wrapKey);
    expect(await recoveryProof(code.canonical)).toBe(code.proof);
    expect(await recoveryProofHash(secrets.proof)).toBe(code.proofHash);
    expect(isRecoveryProofForm(code.proof)).toBe(true);
    // The steps in between: prk = HKDF-Extract (HMAC-SHA256 under the salt),
    // and each output HKDF-Expand of it.
    const prk = await hmac(utf8(vectors.derivation.salt), utf8(code.canonical));
    expect(toHex(prk)).toBe(code.prk);
    expect(await expand(prk, vectors.derivation.proofInfo, 32)).toBe(toHex(secrets.proof));
    expect(await expand(prk, vectors.derivation.wrapInfo, 64)).toBe(code.wrapKey);
  });

  it("each code has its own proof and wrap key", async () => {
    const secrets = await Promise.all(vectors.codes.map((c) => recoveryCodeSecrets(c.canonical)));
    expect(new Set(secrets.map((s) => toHex(s.proof))).size).toBe(vectors.codes.length);
    expect(new Set(secrets.map((s) => toHex(s.wrapKey))).size).toBe(vectors.codes.length);
  });

  it("refuses text that isn't a code's as it's kept", async () => {
    const code = codeNamed("Ben's first code").canonical;
    for (const text of [
      code.toUpperCase(),
      ` ${code}`,
      code.replace(" ", "  "),
      "",
      code.split(" ").slice(1).join(" "),
    ]) {
      await expect(recoveryCodeSecrets(text)).rejects.toThrow();
    }
  });
});

describe("the wrap", () => {
  it.each(vectors.codes)("$name: made with its IV, and opened to the user key", async (code) => {
    const wrap = await wrapUserKey(hex(code.userKey), hex(code.wrapKey), hex(code.iv));
    expect(wrap).toBe(code.wrap);
    expect(isRecoveryWrapForm(wrap)).toBe(true);

    const opened = await openRecoveryWrap(code.wrap, hex(code.wrapKey));
    expect("userKey" in opened && toHex(opened.userKey)).toBe(code.userKey);
  });

  it.each(vectors.wrongKeys)("refuses $name at its MAC", async (wrong) => {
    expect(await openRecoveryWrap(wrong.wrap, hex(wrong.wrapKey))).toEqual({
      refusedAt: wrong.refusedAt,
    });
  });

  it("refuses a changed wrap at its MAC", async () => {
    const code = codeNamed("Ben's first code");
    const [head, data, mac] = code.wrap.split("|");
    const changed = fromB64(data);
    changed[40] ^= 0x01;
    expect(await openRecoveryWrap(`${head}|${toB64(changed)}|${mac}`, hex(code.wrapKey))).toEqual({
      refusedAt: "mac",
    });
  });

  it("refuses a wrap that isn't a 64-byte key's form before checking its MAC", async () => {
    const code = codeNamed("Ben's first code");
    const key = hex(code.wrapKey);
    const short = await type2(key, hex(code.iv), new Uint8Array(32));
    expect(await openRecoveryWrap(short, key)).toEqual({ refusedAt: "form" });
    expect(await openRecoveryWrap(code.wrap.replace("|", " |"), key)).toEqual({
      refusedAt: "form",
    });
    expect(await openRecoveryWrap(`4${code.wrap.slice(1)}`, key)).toEqual({ refusedAt: "form" });
  });

  it("refuses a wrap whose MAC checks but that holds something other than a 64-byte key", async () => {
    const code = codeNamed("Ben's first code");
    const key = hex(code.wrapKey);
    // 65 bytes pad to the same 80-byte ciphertext as 64, so the form takes it
    // and only opening can refuse it.
    const longer = await type2(key, hex(code.iv), new Uint8Array(65).fill(0x20));
    expect(isRecoveryWrapForm(longer)).toBe(true);
    expect(await openRecoveryWrap(longer, key)).toEqual({ refusedAt: "key" });
  });

  it("makes a random IV for each wrap", async () => {
    const code = codeNamed("Ben's first code");
    const one = await wrapUserKey(hex(code.userKey), hex(code.wrapKey));
    const two = await wrapUserKey(hex(code.userKey), hex(code.wrapKey));
    expect(one).not.toBe(two);
    for (const wrap of [one, two]) {
      const opened = await openRecoveryWrap(wrap, hex(code.wrapKey));
      expect("userKey" in opened && toHex(opened.userKey)).toBe(code.userKey);
    }
  });

  it("refuses to wrap anything but a 64-byte user key, or with anything but a 64-byte wrap key", async () => {
    const code = codeNamed("Ben's first code");
    await expect(wrapUserKey(new Uint8Array(32), hex(code.wrapKey))).rejects.toThrow();
    await expect(wrapUserKey(hex(code.userKey), new Uint8Array(63))).rejects.toThrow();
    await expect(makeRecoveryCode(new Uint8Array(32))).rejects.toThrow();
  });

  it("refuses to open with anything but a 64-byte wrap key", async () => {
    const code = codeNamed("Ben's first code");
    await expect(openRecoveryWrap(code.wrap, hex(code.wrapKey).subarray(1))).rejects.toThrow();
  });
});

describe("the forms the server takes", () => {
  it.each(vectors.forms.proofs)("a proof: $name", (form) => {
    expect(isRecoveryProofForm(form.value)).toBe(form.valid);
  });

  it("a proof: one form for each value, so not with bits set after its last byte", () => {
    const proof = codeNamed("Ben's first code").proof;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    // 32 bytes end in three characters and "=": the third's two lowest bits are unused.
    const last = proof.length - 2;
    const withUnusedBits =
      proof.slice(0, last) + alphabet[alphabet.indexOf(proof[last]) ^ 0x01] + proof.slice(last + 1);
    expect(atob(withUnusedBits)).toBe(atob(proof));
    expect(isRecoveryProofForm(withUnusedBits)).toBe(false);
  });

  it("a proof's hash is of 32 bytes only", async () => {
    await expect(recoveryProofHash(new Uint8Array(31))).rejects.toThrow();
  });

  it("a wrap: a 16-byte IV and a 32-byte MAC", async () => {
    const code = codeNamed("Ben's first code");
    const [head, data, mac] = code.wrap.split("|");
    const iv = head.slice(2);
    const shortIv = `2.${toB64(fromB64(iv).subarray(1))}|${data}|${mac}`;
    const shortMac = `${head}|${data}|${toB64(fromB64(mac).subarray(1))}`;
    for (const wrap of [shortIv, shortMac]) {
      expect(isRecoveryWrapForm(wrap)).toBe(false);
      expect(await openRecoveryWrap(wrap, hex(code.wrapKey))).toEqual({ refusedAt: "form" });
    }
  });

  it.each(vectors.forms.wraps)("a wrap: $name", (form) => {
    expect(isRecoveryWrapForm(form.value)).toBe(form.valid);
  });
});

describe("a new recovery code, checked by the device before anything is sent", () => {
  it("is Ben's first code from the same random bytes: the words, the proof's hash, and the wrap", async () => {
    const generation = vectors.generation[0];
    const code = codeNamed("Ben's first code");
    const fixed = fixedRandom(
      hex(generation.randomness).subarray(0, 2 * generation.takes.length),
      hex(code.iv),
    );

    const made = await makeRecoveryCode(hex(code.userKey), fixed.random);

    expect(made).toEqual({
      words: generation.words,
      code: code.code,
      proofHash: code.proofHash,
      wrap: code.wrap,
    });
  });

  it("opens to the user key with the proof it reads back, from the OS's random source", async () => {
    const userKey = hex(codeNamed("Ana's code").userKey);

    const made = await makeRecoveryCode(userKey);

    expect(made.words).toHaveLength(12);
    expect(readRecoveryCode(made.code)).toEqual({ canonical: made.words.join(" ") });
    const secrets = await recoveryCodeSecrets(made.code);
    expect(made.proofHash).toBe(await recoveryProofHash(secrets.proof));
    const opened = await openRecoveryWrap(made.wrap, secrets.wrapKey);
    expect("userKey" in opened && toHex(opened.userKey)).toBe(toHex(userKey));
  });

  it("says so, and gives nothing, when its own wrap opens to another key", async () => {
    jest
      .spyOn(globalThis.crypto.subtle, "decrypt")
      .mockResolvedValueOnce(new Uint8Array(64).fill(7).buffer);

    await expect(makeRecoveryCode(hex(codeNamed("Ana's code").userKey))).rejects.toThrow(
      RecoveryCodeCheckError,
    );
  });

  it("says so, and gives nothing, when its own wrap doesn't open", async () => {
    jest.spyOn(globalThis.crypto.subtle, "verify").mockResolvedValueOnce(false);

    await expect(makeRecoveryCode(hex(codeNamed("Ana's code").userKey))).rejects.toThrow(
      RecoveryCodeCheckError,
    );
  });

  it("refuses a user key that isn't 64 bytes", async () => {
    await expect(makeRecoveryCode(new Uint8Array(32))).rejects.toThrow();
  });
});
