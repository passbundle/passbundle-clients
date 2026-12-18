import { CipherType, FieldType } from "../enums";
import { FieldView } from "../models/view/field.view";

import {
  fieldsWithSignupNote,
  loginNameForSite,
  newGeneratedLogin,
  UNFINISHED_SIGNUP_FIELD_NAME,
  unfinishedSignup,
  websitePage,
  withSignupFinished,
  withSignupState,
} from "./unfinished-signup";

const savedAt = new Date("2026-12-17T10:00:00.000Z");

describe("newGeneratedLogin", () => {
  it("is a login for the page's site: its address, a name from the site, the username, the password, and the note", () => {
    const item = newGeneratedLogin(
      "https://www.harbor-shop.test/join?step=1",
      "hal@harbor-shop.test",
      "Gen3rated-pass-1",
      savedAt,
    )!;

    expect(item.type).toBe(CipherType.Login);
    expect(item.name).toBe("harbor-shop.test");
    expect(item.login.uris.map((u) => u.uri)).toEqual(["https://www.harbor-shop.test/join?step=1"]);
    expect(item.login.username).toBe("hal@harbor-shop.test");
    expect(item.login.password).toBe("Gen3rated-pass-1");
    expect(unfinishedSignup(item)).toEqual({
      v: 1,
      state: "pending",
      site: "www.harbor-shop.test",
      at: savedAt.toISOString(),
    });
  });

  it("has no username yet when none was typed, and no password in its note", () => {
    const item = newGeneratedLogin("https://harbor-shop.test/", "", "Gen3rated-pass-1", savedAt)!;

    expect(item.login.username).toBeUndefined();
    const note = item.fields.find((f) => f.name === UNFINISHED_SIGNUP_FIELD_NAME)!;
    expect(note.type).toBe(FieldType.Text);
    expect(note.value).not.toContain("Gen3rated-pass-1");
  });

  it("is nothing for a page that isn't a website's", () => {
    expect(newGeneratedLogin("chrome://newtab/", "", "Gen3rated-pass-1", savedAt)).toBeNull();
    expect(newGeneratedLogin("not a page", "", "Gen3rated-pass-1", savedAt)).toBeNull();
  });
});

describe("the note's states", () => {
  const item = () => newGeneratedLogin("https://harbor-shop.test/", "hal", "pass-1", savedAt)!;

  it("turns refused, and comes off when the sign-up is finished, other fields kept", () => {
    const other = new FieldView();
    other.name = "Member number";
    other.value = "4471";
    const login = item();
    login.fields = [other, ...login.fields];

    expect(unfinishedSignup(withSignupState(login, "refused"))?.state).toBe("refused");
    const finished = withSignupFinished(login);
    expect(unfinishedSignup(finished)).toBeNull();
    expect(finished.fields.map((f) => f.name)).toEqual(["Member number"]);
    // The item it came from is left as it was, for a save that fails.
    expect(unfinishedSignup(login)).not.toBeNull();
  });

  it("is nothing to change on an item without the note", () => {
    expect(withSignupState(withSignupFinished(item()), "refused")).toBeNull();
  });

  it.each([
    ["not JSON", "{"],
    ["another version", JSON.stringify({ v: 2, state: "pending", site: "a.test", at: savedAt })],
    ["an unknown state", JSON.stringify({ v: 1, state: "done", site: "a.test", at: savedAt })],
    ["a site that isn't a host", JSON.stringify({ v: 1, state: "pending", site: "<b>", at: savedAt })],
    ["no time", JSON.stringify({ v: 1, state: "pending", site: "a.test", at: "soon" })],
  ])("doesn't read a note that's %s", (_, value) => {
    const field = new FieldView();
    field.name = UNFINISHED_SIGNUP_FIELD_NAME;
    field.value = value;

    expect(unfinishedSignup({ fields: [field] })).toBeNull();
  });

  it("sets and takes the note off a list of fields", () => {
    const note = { v: 1 as const, state: "pending" as const, site: "a.test", at: savedAt.toISOString() };
    const fields = fieldsWithSignupNote([], note);

    expect(fields).toHaveLength(1);
    expect(fieldsWithSignupNote(fields, null)).toEqual([]);
  });
});

describe("loginNameForSite and websitePage", () => {
  it("names a login by its site's host, without www", () => {
    expect(loginNameForSite("https://www.airfrance.com/en/sign-up")).toBe("airfrance.com");
    expect(loginNameForSite("http://intranet.example.test:8080/")).toBe("intranet.example.test");
  });

  it("knows only websites' pages", () => {
    expect(websitePage("https://example.test/")).not.toBeNull();
    expect(websitePage("chrome-extension://abc/popup/index.html")).toBeNull();
    expect(websitePage("about:blank")).toBeNull();
    expect(loginNameForSite("chrome://newtab/")).toBeNull();
    expect(loginNameForSite(undefined)).toBeNull();
  });
});
