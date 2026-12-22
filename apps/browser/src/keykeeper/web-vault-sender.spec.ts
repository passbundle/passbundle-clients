import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";

import { fromWebVaultPage, isSignInWebVaultOrigin, originOf, topPageOf } from "./web-vault-sender";

describe("web-vault-sender", () => {
  const vault = "https://vault.example.test";
  const tab = { id: 4 } as chrome.tabs.Tab;
  const page = (url: string, extra: Partial<chrome.runtime.MessageSender> = {}) =>
    ({ id: chrome.runtime.id, tab, frameId: 0, url, ...extra }) as chrome.runtime.MessageSender;

  describe("originOf", () => {
    it("gives an address's origin, and null for none or an opaque one", () => {
      expect(originOf("https://vault.example.test/#/vault?x=1")).toBe(vault);
      expect(originOf("https://vault.example.test:8443/")).toBe("https://vault.example.test:8443");
      expect(originOf("data:text/html,hi")).toBeNull();
      expect(originOf("not an address")).toBeNull();
      expect(originOf(undefined)).toBeNull();
      expect(originOf("")).toBeNull();
    });
  });

  describe("topPageOf", () => {
    it("gives the address of a tab's top frame", () => {
      expect(topPageOf(page(`${vault}/#/vault`))).toBe(`${vault}/#/vault`);
    });

    it("gives nothing for a frame, an extension page, another extension, or no tab", () => {
      expect(topPageOf(page(vault, { frameId: 3 }))).toBeNull();
      expect(topPageOf(page(chrome.runtime.getURL("popup/index.html")))).toBeNull();
      expect(topPageOf(page(vault, { id: "another-extension" }))).toBeNull();
      expect(topPageOf(page(vault, { tab: undefined }))).toBeNull();
      expect(topPageOf(page(vault, { url: undefined }))).toBeNull();
      expect(topPageOf(undefined)).toBeNull();
    });
  });

  describe("fromWebVaultPage", () => {
    it("takes the web vault's own top frame, at any path", () => {
      expect(fromWebVaultPage(page(`${vault}/#/settings`), vault)).toBe(true);
      expect(fromWebVaultPage(page(`${vault}/sso-connector.html?code=x`), `${vault}/`)).toBe(true);
    });

    it("refuses the same host over http, on another port, or a sibling host", () => {
      expect(fromWebVaultPage(page("http://vault.example.test/"), vault)).toBe(false);
      expect(fromWebVaultPage(page("https://vault.example.test:8443/"), vault)).toBe(false);
      expect(fromWebVaultPage(page("https://evil.vault.example.test/"), vault)).toBe(false);
      expect(fromWebVaultPage(page("https://example.test/"), vault)).toBe(false);
    });

    it("refuses the web vault in a frame, and anything when there's no web vault", () => {
      expect(fromWebVaultPage(page(vault, { frameId: 2 }), vault)).toBe(false);
      expect(fromWebVaultPage(page(vault), null)).toBe(false);
      expect(fromWebVaultPage(page(vault), "")).toBe(false);
    });
  });

  describe("isSignInWebVaultOrigin", () => {
    const environmentService = mock<EnvironmentService>();
    environmentService.environment$ = new BehaviorSubject({
      getWebVaultUrl: () => `${vault}/`,
    } as Environment);

    it("takes the web vault's exact origin", async () => {
      await expect(isSignInWebVaultOrigin(environmentService, vault)).resolves.toBe(true);
    });

    it("refuses another port, plain http, upstream's host, a sibling, or none", async () => {
      for (const origin of [
        "https://vault.example.test:8443",
        "http://vault.example.test",
        "https://vault.bitwarden.com",
        "https://evil.vault.example.test",
        "null",
        undefined,
      ]) {
        await expect(isSignInWebVaultOrigin(environmentService, origin)).resolves.toBe(false);
      }
    });
  });
});
