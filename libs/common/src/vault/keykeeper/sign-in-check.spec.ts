import { CipherType } from "../enums";
import { CipherView } from "../models/view/cipher.view";
import { LoginUriView } from "../models/view/login-uri.view";
import { LoginView } from "../models/view/login.view";

import {
  mayCheckSignIn,
  mergeSignInChecks,
  readSignInChecks,
  SIGN_IN_CHECK_EVERY_MS,
  SignInCheckRecord,
  signInCheckWait,
  withSignInCheck,
} from "./sign-in-check";

function login(): CipherView {
  const item = new CipherView();
  item.id = "item-1";
  item.type = CipherType.Login;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.username = "alice";
  item.login.password = "saved-password-1";
  item.login.passwordRevisionDate = new Date("2026-12-01T09:00:00.000Z");
  const website = new LoginUriView();
  website.uri = "https://accounts.example.test/login";
  item.login.uris = [website];
  return item;
}

describe("Keykeeper: Check sign-in's record and guard", () => {
  const now = new Date("2026-12-18T10:00:00.000Z");
  const record = (result: SignInCheckRecord["result"], at: Date): SignInCheckRecord => ({
    at: at.toISOString(),
    result,
  });

  it("keeps the date and the result of each login's last check, and nothing else", () => {
    const checks = withSignInCheck(null, "item-1", "works", now);
    expect(checks).toEqual({ "item-1": { at: now.toISOString(), result: "works" } });
    expect(JSON.stringify(checks)).not.toContain("saved-password-1");
  });

  it("merges two devices' records by the later check of each login", () => {
    const early = new Date("2026-12-17T10:00:00.000Z");
    const merged = mergeSignInChecks(
      { a: record("works", early), b: record("failed", now) },
      { a: record("failed", now), b: record("works", early), c: record("unsure", early) },
    );
    expect(merged).toEqual({
      a: record("failed", now),
      b: record("failed", now),
      c: record("unsure", early),
    });
  });

  it("drops records that don't read cleanly", () => {
    expect(
      readSignInChecks({
        good: { at: now.toISOString(), result: "works" },
        "bad id!": { at: now.toISOString(), result: "works" },
        wrong: { at: now.toISOString(), result: "great" },
        undated: { at: "yesterday", result: "works" },
      }),
    ).toEqual({ good: { at: now.toISOString(), result: "works" } });
    expect(readSignInChecks(null)).toEqual({});
    expect(readSignInChecks(["x"])).toEqual({});
  });

  it("waits an hour between checks of a login, and after one that didn't work, until the password changes", () => {
    const item = login();
    expect(signInCheckWait(null, item, now)).toBeNull();

    const works = record("works", now);
    expect(signInCheckWait(works, item, new Date(now.getTime() + 59 * 60_000))).toBe("recent");
    expect(signInCheckWait(works, item, new Date(now.getTime() + SIGN_IN_CHECK_EVERY_MS))).toBeNull();

    const failed = record("failed", now);
    expect(signInCheckWait(failed, item, new Date(now.getTime() + 24 * 60 * 60_000))).toBe(
      "failedUnchanged",
    );
    // The person changed the password after the check: it may check again (once the hour is up).
    item.login.passwordRevisionDate = new Date("2026-12-18T11:00:00.000Z");
    expect(signInCheckWait(failed, item, new Date(now.getTime() + 2 * 60 * 60_000))).toBeNull();
  });

  it("needs only seeing the password, so view-only members may check, and follows the organization's setting", () => {
    expect(mayCheckSignIn(login())).toBe(true);
    const viewOnly = login();
    viewOnly.edit = false;
    expect(mayCheckSignIn(viewOnly)).toBe(true);
    const hidden = login();
    hidden.viewPassword = false;
    expect(mayCheckSignIn(hidden)).toBe(false);
    const shared = login();
    shared.organizationId = "org-1";
    shared.edit = false;
    expect(mayCheckSignIn(shared)).toBe(false);
    expect(mayCheckSignIn(shared, (org) => org === "org-1")).toBe(true);
    const noSite = login();
    noSite.login.uris = [];
    expect(mayCheckSignIn(noSite)).toBe(false);
  });
});
