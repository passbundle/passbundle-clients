import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { LoginUriView } from "@bitwarden/common/vault/models/view/login-uri.view";
import { LoginView } from "@bitwarden/common/vault/models/view/login.view";

import {
  changeable,
  confirmCounts,
  exposedOnes,
  firstTicked,
  groupWaiting,
  inPlace,
  reusedOnes,
  totals,
  weakOnes,
} from "./password-change-several";

function login(id: string, password: string, host: string, more: Partial<CipherView> = {}) {
  const item = new CipherView();
  item.id = id;
  item.name = `Login ${id}`;
  item.type = CipherType.Login;
  item.edit = true;
  item.viewPassword = true;
  item.login = new LoginView();
  item.login.username = "frontdesk";
  item.login.password = password;
  const website = new LoginUriView();
  website.uri = `https://${host}/login`;
  item.login.uris = [website];
  return Object.assign(item, more);
}

describe("Keykeeper: Change several, picking and the report", () => {
  it("offers only logins the person may change on their sites", () => {
    const mine = login("a", "pw-a", "a.example.test");
    const readOnly = login("b", "pw-b", "b.example.test", { edit: false });
    const shared = login("c", "pw-c", "c.example.test", { organizationId: "org-1" });
    expect(changeable([mine, readOnly, shared], () => false)).toEqual([mine]);
    expect(changeable([mine, readOnly, shared], (org) => org === "org-1")).toEqual([mine, shared]);
  });

  it("finds weak, reused, and exposed passwords by Health's rules", () => {
    const a = login("a", "123456", "a.example.test");
    const b = login("b", "123456", "b.example.test");
    const c = login("c", "a strong unique password 2026!", "c.example.test");
    expect(weakOnes([a, b, c], (password) => (password === "123456" ? 0 : 4))).toEqual([a, b]);
    expect(reusedOnes([a, b, c])).toEqual([a, b]);
    expect(exposedOnes([a, b, c], new Map([["123456", 9], [c.login.password, 0]]))).toEqual([a, b]);
  });

  it("finds a place's logins: a personal folder, an organization, or a shared folder", () => {
    const a = login("a", "p", "a.example.test", { folderId: "work" });
    const b = login("b", "p", "b.example.test");
    const c = login("c", "p", "c.example.test", { organizationId: "org-1", collectionIds: ["front"] });
    expect(inPlace([a, b, c], { kind: "folder", folderId: "work" })).toEqual([a]);
    expect(inPlace([a, b, c], { kind: "folder", folderId: null })).toEqual([b]);
    expect(inPlace([a, b, c], { kind: "personal" })).toEqual([a, b]);
    expect(inPlace([a, b, c], { kind: "organization", organizationId: "org-1" })).toEqual([c]);
    expect(inPlace([a, b, c], { kind: "sharedFolder", collectionId: "front" })).toEqual([c]);
  });

  it("ticks at most 50 of what a source offers", () => {
    const many = Array.from({ length: 62 }, (_, i) => login(`id-${i}`, "p", "a.example.test"));
    const ticked = firstTicked(many);
    expect(ticked.size).toBe(50);
    expect(ticked.has("id-0")).toBe(true);
    expect(ticked.has("id-50")).toBe(false);
  });

  it("counts for the confirm screen: sites, and how many likely go through on their own or need the person", () => {
    const withKey = login("a", "p", "accounts.example.test", {});
    withKey.login.totp = "JBSWY3DPEHPK3PXP";
    const codeSite = login("b", "p", "accounts.intuit.com");
    const linkSite = login("c", "p", "www.dropbox.com");
    const unknown = login("d", "p", "accounts.example.test");
    expect(confirmCounts([withKey, codeSite, linkSite, unknown])).toEqual({
      total: 4,
      sites: ["accounts.example.test", "accounts.intuit.com", "www.dropbox.com"],
      onTheirOwn: 1,
      needYou: 2,
      unknown: 1,
    });
  });

  it("totals the report, and groups what waits for the person by what they have to do", () => {
    const rows = [
      { cipherId: "a", result: "waiting" as const, reason: "keykeeperChangeSeveralNeedCaptcha" },
      { cipherId: "b", result: "changed" as const, reason: null },
      { cipherId: "c", result: "waiting" as const, reason: "keykeeperChangeSeveralNeedSms" },
      { cipherId: "d", result: "waiting" as const, reason: "keykeeperChangeSeveralNeedCaptcha" },
      { cipherId: "e", result: null, reason: null },
    ];
    expect(totals(rows)).toMatchObject({ waiting: 3, changed: 1, skipped: 0 });
    expect(groupWaiting(rows)).toEqual([
      { need: "keykeeperChangeSeveralNeedCaptcha", ids: ["a", "d"] },
      { need: "keykeeperChangeSeveralNeedSms", ids: ["c"] },
    ]);
  });
});
