import {
  asksAgain,
  chosenPasskeySites,
  coversRelyingParty,
  orgAskingAgainWords,
  orgPasskeyAskAgainFrom,
  orgsAskingAgain,
  ownPasskeyAskAgainFrom,
  ownPasskeyAskAgainOpened,
  ownPasskeySitesText,
  PASSKEY_ASK_AGAIN_OFF,
  PasskeyAskAgain,
  PasskeyAskAgainOrg,
  passkeySite,
} from "./passkey-ask-again";

// The cases every copy of the site rules is tested on: the server's
// (keykeeper_passkey_ask_again.rs) and the core's (passkey_ask_again.rs) too.
const KEPT: [string, string][] = [
  ["example.com", "example.com"],
  ["  Example.COM  ", "example.com"],
  ["https://www.example.com/login?next=1", "www.example.com"],
  ["example.com:8443", "example.com"],
  ["example.com.", "example.com"],
  ["http://example.com#top", "example.com"],
  ["localhost", "localhost"],
  ["xn--bcher-kva.example", "xn--bcher-kva.example"],
  ["login.example.co.uk", "login.example.co.uk"],
  ["a-b.example", "a-b.example"],
  ["4chan.org", "4chan.org"],
];

const REFUSED = [
  "",
  "   ",
  "https://",
  "exa mple.com",
  "example..com",
  ".example.com",
  "-example.com",
  "example-.com",
  "bücher.example",
  "user@example.com",
  "*.example.com",
  "example.com..",
  "192.168.1.1",
  "example_site.com",
];

const every: PasskeyAskAgain = { mode: "everySite", sites: [] };
const chosen = (...sites: string[]): PasskeyAskAgain => ({ mode: "chosenSites", sites });
const org = (
  setting: PasskeyAskAgain,
  member = true,
  name = "Acme Dental",
): PasskeyAskAgainOrg => ({
  id: name,
  name,
  member,
  setting,
});

describe("asking again before a passkey sign-in", () => {
  describe("a site", () => {
    it.each(KEPT)("keeps %j as %j", (typed, kept) => {
      expect(passkeySite(typed)).toBe(kept);
    });

    it.each(REFUSED)("refuses %j", (typed) => {
      expect(passkeySite(typed)).toBeNull();
    });

    it("has parts of at most 63 characters, and at most 253 in all", () => {
      const part = "a".repeat(63);
      expect(passkeySite(`${part}.com`)).not.toBeNull();
      expect(passkeySite(`${"a".repeat(64)}.com`)).toBeNull();
      const long = [part, part, part, "b".repeat(61)].join(".");
      expect(long.length).toBe(253);
      expect(passkeySite(long)).toBe(long);
      expect(passkeySite(`c${long}`)).toBeNull();
    });
  });

  describe("chosen sites", () => {
    it("are checked line by line, kept once, in their order, blank lines not counting", () => {
      expect(chosenPasskeySites(["Example.com", "", "https://example.com/x", "bank.test"])).toEqual(
        {
          sites: ["example.com", "bank.test"],
        },
      );
      expect(chosenPasskeySites(["", "bank.test", "x y"])).toEqual({
        error: "Line 3 isn't a site, such as example.com.",
      });
      expect(chosenPasskeySites(["  "])).toEqual({
        error: "Add at least one site, such as example.com.",
      });
      const many = Array.from({ length: 101 }, (_, n) => `site${n}.test`);
      expect(chosenPasskeySites(many)).toEqual({ error: "Choose at most 100 sites." });
      expect(chosenPasskeySites(many.slice(0, 100))).toEqual({ sites: many.slice(0, 100) });
    });

    it("cover a relying party ID that's the same domain or one under it", () => {
      expect(coversRelyingParty("example.com", "example.com")).toBe(true);
      expect(coversRelyingParty("example.com", "login.example.com")).toBe(true);
      expect(coversRelyingParty("example.com", "Login.Example.com")).toBe(true);
      expect(coversRelyingParty("example.com", "a.b.example.com")).toBe(true);
      expect(coversRelyingParty("example.com", "notexample.com")).toBe(false);
      expect(coversRelyingParty("example.com", "example.com.evil.test")).toBe(false);
      expect(coversRelyingParty("login.example.com", "example.com")).toBe(false);
      expect(coversRelyingParty("example.com", "example.co")).toBe(false);
    });
  });

  describe("what the server sent", () => {
    it("is off for an older server, and for anything it doesn't know", () => {
      expect(orgPasskeyAskAgainFrom(undefined)).toEqual(PASSKEY_ASK_AGAIN_OFF);
      expect(orgPasskeyAskAgainFrom({ mode: "always" })).toEqual(PASSKEY_ASK_AGAIN_OFF);
      expect(orgPasskeyAskAgainFrom({ mode: "chosenSites", sites: [] })).toEqual(
        PASSKEY_ASK_AGAIN_OFF,
      );
      expect(orgPasskeyAskAgainFrom({ mode: "chosenSites", sites: ["not a site"] })).toEqual(
        PASSKEY_ASK_AGAIN_OFF,
      );
      expect(orgPasskeyAskAgainFrom({ mode: "everySite", sites: ["bank.test"] })).toEqual(every);
      expect(orgPasskeyAskAgainFrom({ mode: "chosenSites", sites: ["Bank.test", 7] })).toEqual(
        chosen("bank.test"),
      );
      expect(ownPasskeyAskAgainFrom(undefined)).toEqual({ mode: "off", encryptedSites: null });
      expect(ownPasskeyAskAgainFrom({ mode: "chosenSites", encryptedSites: "" })).toEqual({
        mode: "off",
        encryptedSites: null,
      });
      expect(ownPasskeyAskAgainFrom({ mode: "chosenSites", encryptedSites: "2.a|b|c" })).toEqual({
        mode: "chosenSites",
        encryptedSites: "2.a|b|c",
      });
    });

    it("opens a person's sites from their JSON list, and asks on every site when it can't", () => {
      const own = { mode: "chosenSites" as const, encryptedSites: "2.a|b|c" };
      expect(ownPasskeyAskAgainOpened(own, ownPasskeySitesText(["bank.test"]))).toEqual(
        chosen("bank.test"),
      );
      expect(ownPasskeyAskAgainOpened(own, null)).toEqual(every);
      expect(ownPasskeyAskAgainOpened(own, "not json")).toEqual(every);
      expect(ownPasskeyAskAgainOpened(own, "[]")).toEqual(every);
      expect(ownPasskeyAskAgainOpened({ mode: "off", encryptedSites: null }, null)).toEqual(
        PASSKEY_ASK_AGAIN_OFF,
      );
    });
  });

  describe("which wins", () => {
    it("is the stricter: the person's or any organization they're a member of that asks", () => {
      expect(asksAgain(PASSKEY_ASK_AGAIN_OFF, [], "bank.test")).toBe(false);
      expect(asksAgain(every, [], "bank.test")).toBe(true);
      expect(asksAgain(chosen("bank.test"), [], "login.bank.test")).toBe(true);
      expect(asksAgain(chosen("bank.test"), [], "mail.test")).toBe(false);
      // An organization's every site beats the person's chosen sites.
      expect(asksAgain(chosen("bank.test"), [org(every)], "mail.test")).toBe(true);
      // Chosen sites add up.
      expect(asksAgain(chosen("bank.test"), [org(chosen("mail.test"))], "mail.test")).toBe(true);
      // The person can't turn an organization's off.
      expect(asksAgain(PASSKEY_ASK_AGAIN_OFF, [org(chosen("mail.test"))], "mail.test")).toBe(true);
      // An invited or revoked membership never counts.
      expect(asksAgain(PASSKEY_ASK_AGAIN_OFF, [org(every, false)], "mail.test")).toBe(false);
    });

    it("names each organization that asks, in a sentence", () => {
      const orgs = [
        org(every),
        org(chosen("bank.test", "mail.test"), true, "Northwind"),
        org(PASSKEY_ASK_AGAIN_OFF, true, "Off Co"),
        org(every, false, "Invited Co"),
      ];
      expect(orgsAskingAgain(orgs).map(orgAskingAgainWords)).toEqual([
        "Acme Dental asks on every site.",
        "Northwind asks on: bank.test, mail.test.",
      ]);
    });
  });
});
