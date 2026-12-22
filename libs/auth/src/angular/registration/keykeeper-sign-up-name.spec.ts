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
    localStorage.setItem("keykeeperSignUpName", "{not json");
    expect(signUpNameFor("ana@example.test", NOW)).toBeNull();
    // Never in the address: only this device's storage holds it.
    rememberSignUpName("ana@example.test", "Ana", NOW);
    expect(JSON.stringify(localStorage)).toContain("Ana");
  });
});
