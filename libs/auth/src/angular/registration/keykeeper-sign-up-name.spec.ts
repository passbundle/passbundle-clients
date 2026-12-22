// Keykeeper: the name typed at the start of signing up, for the master
// password rules at its end (DESIGN.md, "Master password rules (D47.3)").

import { rememberSignUpName, signUpNameFor } from "./keykeeper-sign-up-name";

describe("the sign-up's name, kept for its end", () => {
  const NOW = Date.UTC(2026, 11, 21, 12);
  const HOUR = 60 * 60 * 1000;

  beforeEach(() => localStorage.clear());

  it("is the name typed for that email, in any case, for a day", () => {
    rememberSignUpName(" Ana@Example.test ", " Quintavius Bellingham ", NOW);
    expect(signUpNameFor("ana@example.TEST", NOW + HOUR)).toBe("Quintavius Bellingham");
    expect(signUpNameFor("ana@example.test", NOW + 25 * HOUR)).toBeNull();
    expect(signUpNameFor("ana@example.test", NOW - HOUR)).toBeNull();
  });

  it("is nobody else's", () => {
    rememberSignUpName("ana@example.test", "Ana", NOW);
    expect(signUpNameFor("ben@example.test", NOW)).toBeNull();
    expect(signUpNameFor(null, NOW)).toBeNull();
  });

  it("goes when the next sign-up gives no name, and never breaks on what's kept", () => {
    rememberSignUpName("ana@example.test", "Ana", NOW);
    rememberSignUpName("ana@example.test", "", NOW);
    expect(signUpNameFor("ana@example.test", NOW)).toBeNull();
    for (const damaged of ["{not json", "{}", '[{"email":1}]', "null"]) {
      localStorage.setItem("keykeeperSignUpName", damaged);
      expect(signUpNameFor("ana@example.test", NOW)).toBeNull();
    }
    // Never in the address: only this device's storage holds it.
    rememberSignUpName("ana@example.test", "Ana", NOW);
    expect(JSON.stringify(localStorage)).toContain("Ana");
  });

  it("is kept for each of two sign-ups started in one browser, in either order", () => {
    const A = "ana@example.test";
    const B = "ben@example.test";
    for (const [first, second] of [
      [A, B],
      [B, A],
    ]) {
      for (const bName of ["Ben", null]) {
        localStorage.clear();
        const names: Record<string, string | null> = { [A]: "Ana", [B]: bName };
        rememberSignUpName(first, names[first], NOW);
        rememberSignUpName(second, names[second], NOW + HOUR);
        // A's link opened after B started, and B's after A: each its own.
        expect(signUpNameFor(A, NOW + 2 * HOUR)).toBe("Ana");
        expect(signUpNameFor(B, NOW + 2 * HOUR)).toBe(bName);
      }
    }
  });

  it("forgets only that address for a blank name", () => {
    rememberSignUpName("ana@example.test", "Ana", NOW);
    rememberSignUpName("ben@example.test", "Ben", NOW);
    rememberSignUpName("BEN@example.test ", " ", NOW);
    expect(signUpNameFor("ana@example.test", NOW)).toBe("Ana");
    expect(signUpNameFor("ben@example.test", NOW)).toBeNull();
  });

  it("leaves nothing behind once a day has passed", () => {
    rememberSignUpName("ana@example.test", "Ana", NOW);
    rememberSignUpName("ben@example.test", "Ben", NOW + HOUR);
    expect(signUpNameFor("ana@example.test", NOW + 25 * HOUR)).toBeNull();
    // Ana's is gone from the disk; Ben's day isn't over.
    expect(localStorage.getItem("keykeeperSignUpName")).not.toContain("Ana");
    expect(signUpNameFor("ben@example.test", NOW + 25 * HOUR)).toBe("Ben");
    expect(signUpNameFor("ben@example.test", NOW + 26 * HOUR)).toBeNull();
    expect(localStorage.getItem("keykeeperSignUpName")).toBeNull();
    // A new sign-up's write drops the old ones too.
    rememberSignUpName("ana@example.test", "Ana", NOW);
    rememberSignUpName("cy@example.test", "Cy", NOW + 30 * HOUR);
    expect(localStorage.getItem("keykeeperSignUpName")).not.toContain("Ana");
  });
});
