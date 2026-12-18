import { CipherType } from "../enums";
import { CipherView } from "../models/view/cipher.view";
import { LoginUriView } from "../models/view/login-uri.view";
import { LoginView } from "../models/view/login.view";

import {
  lastSignInCheck,
  mayCheckSignIn,
  SIGN_IN_CHECK_EVERY_MS,
  SIGN_IN_CHECK_FIELD_NAME,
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

  it("records the result, the time, and the password's revision date, and nothing secret", () => {
    const checked = withSignInCheck(login(), "works", now);
    const field = checked.fields.find((f) => f.name === SIGN_IN_CHECK_FIELD_NAME)!;
    expect(field.value).not.toContain("saved-password-1");
    expect(lastSignInCheck(checked)).toEqual({
      v: 1,
      result: "works",
      at: now.toISOString(),
      passwordAt: "2026-12-01T09:00:00.000Z",
    });
    // A new check replaces the old record, and nothing else in the item changes.
    const again = withSignInCheck(checked, "unsure", now);
    expect(again.fields.filter((f) => f.name === SIGN_IN_CHECK_FIELD_NAME)).toHaveLength(1);
    expect(again.login.password).toBe("saved-password-1");
  });

  it("ignores a record that doesn't read cleanly", () => {
    const item = login();
    for (const value of ["not json", '{"v":2}', '{"v":1,"result":"great","at":"x","passwordAt":""}']) {
      item.fields = [Object.assign(Object.create(null), { name: SIGN_IN_CHECK_FIELD_NAME, value })];
      expect(lastSignInCheck(item)).toBeNull();
    }
  });

  it("waits an hour between checks of a login, and after one that didn't work, until the password changes", () => {
    const item = login();
    expect(signInCheckWait(item, now)).toBeNull();

    const works = withSignInCheck(item, "works", now);
    expect(signInCheckWait(works, new Date(now.getTime() + 59 * 60_000))).toBe("recent");
    expect(signInCheckWait(works, new Date(now.getTime() + SIGN_IN_CHECK_EVERY_MS))).toBeNull();

    const failed = withSignInCheck(item, "failed", now);
    expect(signInCheckWait(failed, new Date(now.getTime() + 24 * 60 * 60_000))).toBe(
      "failedUnchanged",
    );
    // The person changed the password: it may check again (once the hour is up).
    failed.login.passwordRevisionDate = new Date("2026-12-18T11:00:00.000Z");
    expect(signInCheckWait(failed, new Date(now.getTime() + 2 * 60 * 60_000))).toBeNull();
  });

  it("is for the same logins as an assisted password change", () => {
    expect(mayCheckSignIn(login())).toBe(true);
    const readOnly = login();
    readOnly.edit = false;
    expect(mayCheckSignIn(readOnly)).toBe(false);
    const shared = login();
    shared.organizationId = "org-1";
    expect(mayCheckSignIn(shared)).toBe(false);
    expect(mayCheckSignIn(shared, (org) => org === "org-1")).toBe(true);
  });
});
