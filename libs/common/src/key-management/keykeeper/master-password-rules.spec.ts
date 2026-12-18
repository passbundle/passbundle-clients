// Keykeeper: the master password rules against their examples
// (master-password-rules-v1.vectors.json, the meta repo's
// docs/vectors/master-password-rules-v1.json; tier 1 checks the copy), which
// the apps' core checks too. And the words: each problem's sentence and both
// guides in brand/messages.en.json are the ones the examples give, which are
// DESIGN.md's ("Master password rules (D47.3)").

import { translate } from "../../billing/keykeeper/plan-messages.spec-util";
import { EFFLongWordList } from "../../platform/misc/wordlist";

import {
  MASTER_PASSWORD_FEWEST,
  MASTER_PASSWORD_MESSAGE_KEYS,
  MASTER_PASSWORD_MOST,
  MasterPasswordProblem,
  masterPasswordCharacters,
  masterPasswordProblem,
  masterPasswordUserInputs,
  suggestMasterPassword,
} from "./master-password-rules";
import * as vectors from "./master-password-rules-v1.vectors.json";

type Case = {
  why: string;
  password?: string;
  passwordUtf16?: string[];
  email: string | null;
  name: string | null;
  verdict: MasterPasswordProblem | "ok";
  characters?: number;
};

/** The case's password: as given, or from its UTF-16 code units. */
function passwordOf(c: Case): string {
  if (c.passwordUtf16 != null) {
    return String.fromCharCode(...c.passwordUtf16.map((unit) => parseInt(unit, 16)));
  }
  return c.password ?? "";
}

describe("master password rules", () => {
  it("has the examples' numbers", () => {
    expect(MASTER_PASSWORD_FEWEST).toBe(vectors.fewest);
    expect(MASTER_PASSWORD_MOST).toBe(vectors.most);
    expect(vectors.word).toBe("passbundle");
  });

  describe.each(vectors.cases as Case[])("$why", (c) => {
    it(`is ${c.verdict}`, () => {
      const password = passwordOf(c);
      const problem = masterPasswordProblem(password, { email: c.email, name: c.name });
      expect(problem ?? "ok").toBe(c.verdict);
      if (c.characters != null) {
        expect(masterPasswordCharacters(password)).toBe(c.characters);
      }
    });
  });

  it.each(vectors.userInputs)("gives zxcvbn the user inputs: $why", (c) => {
    expect(masterPasswordUserInputs({ email: c.email, name: c.name })).toEqual(c.inputs);
  });

  it("gives zxcvbn only the first 100 characters, with the user inputs", () => {
    const seen: [string, string[]][] = [];
    const password = "b".repeat(150);
    masterPasswordProblem(password, { email: "ana@example.test", name: "Ana" }, (p, inputs) => {
      seen.push([p, inputs]);
      return 4;
    });
    expect(seen).toEqual([
      ["b".repeat(100), ["ana@example.test", "ana", "example", "test", "passbundle"]],
    ]);
  });

  it("says each problem, and a leaked password, in the examples' words", () => {
    const messages = vectors.messages as Record<string, string>;
    for (const [problem, key] of Object.entries(MASTER_PASSWORD_MESSAGE_KEYS)) {
      expect(translate(key)).toBe(messages[problem]);
    }
    expect(translate("keykeeperMasterPasswordLeakedLater")).toBe(messages.leakedLater);
    expect(translate("keykeeperMasterPasswordChangeIt")).toBe(messages.changeIt);
    expect(translate("keykeeperMasterPasswordSuggest")).toBe(messages.suggest);
  });

  it("has the guide's words: all of them at sign-up, the first three sentences elsewhere", () => {
    expect(translate("keykeeperMasterPasswordGuideSignUp")).toBe(vectors.guide.signUp);
    expect(translate("keykeeperMasterPasswordGuide")).toBe(vectors.guide.elsewhere);
    expect(vectors.guide.signUp.startsWith(vectors.guide.elsewhere + " ")).toBe(true);
  });

  describe("Suggest one", () => {
    it("is six words from the list, between hyphens, that the rules take", () => {
      const account = { email: "ana@example.test", name: "Ana" };
      for (let i = 0; i < 20; i++) {
        // The words drawn, by the numbers the random source gave.
        const drawn: number[] = [];
        const random = () => {
          const value = globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
          drawn.push(value);
          return value;
        };
        const suggested = suggestMasterPassword(account, random);
        const words = drawn
          .filter((value) => value < Math.floor(2 ** 32 / 7776) * 7776)
          .map((value) => EFFLongWordList[value % 7776]);
        // Some of the list's own words have a hyphen ("t-shirt"), so the
        // suggestion is compared with the words drawn, not split: the last
        // six, after any the rules wouldn't take.
        expect(words.length % 6).toBe(0);
        expect(suggested).toBe(words.slice(-6).join("-"));
        expect(masterPasswordProblem(suggested, account)).toBeNull();
      }
      expect(EFFLongWordList).toHaveLength(7776);
    });

    it("draws from the OS's random source on its own", () => {
      const suggested = suggestMasterPassword({ email: "ana@example.test" });
      expect(suggested).toMatch(/^[a-z]+(-[a-z]+){5,}$/);
      expect(masterPasswordProblem(suggested, { email: "ana@example.test" })).toBeNull();
    });

    it("draws again a number that would make some words likelier", () => {
      // 2^32 isn't a multiple of 7,776: its top 2,560 values are drawn again.
      const values = [0xffff_ffff, 0xffff_f600, 1, 2, 3, 4, 5, 6];
      const random = () => values.shift() ?? 7;
      const suggested = suggestMasterPassword({ email: null }, random);
      expect(suggested).toBe(EFFLongWordList.slice(1, 7).join("-"));
    });

    it("is made again when the rules wouldn't take it for this account", () => {
      // The first six words make the account's email; the next six don't.
      const first = EFFLongWordList.slice(0, 6);
      const email = first.join("") + "@example.test";
      let n = 0;
      const random = () => n++;
      const suggested = suggestMasterPassword({ email }, random);
      expect(suggested).toBe(EFFLongWordList.slice(6, 12).join("-"));
    });
  });
});
