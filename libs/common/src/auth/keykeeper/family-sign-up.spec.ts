import {
  bindFamilySignUp,
  familySignUp,
  forgetFamilySignUp,
  keepFamilySignUp,
  takeFamilySignUp,
} from "./family-sign-up";

// Keykeeper: a family's invite link, kept while someone makes an account with
// it (DESIGN.md, "A family's invite link", "Signing up with the link").
describe("a family's invite link kept for sign-up", () => {
  const link = {
    organizationId: "0a3d6f9c-2e5b-4a8d-b1c4-7f0a3d6e9b27",
    token: "dGhpcnR5LXR3byBieXRlcyBvZiBhIHRlc3QgdG9rZW4",
  };
  const noon = Date.UTC(2026, 11, 21, 12);
  const hour = 60 * 60 * 1000;

  const KEY = "keykeeperFamilySignUp";

  beforeEach(() => localStorage.clear());

  it("is kept with the family and the token only, and found again", () => {
    keepFamilySignUp(link, noon);

    expect(familySignUp(noon + hour)).toEqual(link);
    const kept = JSON.parse(localStorage.getItem(KEY)!);
    expect(Object.keys(kept).sort()).toEqual(["keptAt", "organizationId", "token"]);
  });

  it("is gone after a day, and forgotten then", () => {
    keepFamilySignUp(link, noon);

    expect(familySignUp(noon + 24 * hour)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("is none when nothing was kept, when it was forgotten, or when what's there isn't one", () => {
    expect(familySignUp(noon)).toBeNull();

    keepFamilySignUp(link, noon);
    forgetFamilySignUp();
    expect(familySignUp(noon)).toBeNull();

    localStorage.setItem(KEY, "not json");
    expect(familySignUp(noon)).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ organizationId: 1, keptAt: noon }));
    expect(familySignUp(noon)).toBeNull();
  });

  it("is none when it says it was kept later than now", () => {
    keepFamilySignUp(link, noon + hour);

    expect(familySignUp(noon)).toBeNull();
  });

  it("goes with the last step of the address the first step bound it to, once", () => {
    keepFamilySignUp(link, noon);
    bindFamilySignUp(" Sofia@Example.com ", noon);

    expect(takeFamilySignUp("sofia@example.com", noon + hour)).toEqual(link);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(takeFamilySignUp("sofia@example.com", noon + hour)).toBeNull();
  });

  it("goes with no other address's last step, nor one before the first step bound it, and is forgotten", () => {
    keepFamilySignUp(link, noon);
    expect(takeFamilySignUp("sofia@example.com", noon)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();

    keepFamilySignUp(link, noon);
    bindFamilySignUp("sofia@example.com", noon);
    expect(takeFamilySignUp("someone-else@example.com", noon)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
