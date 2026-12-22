// Keykeeper: where the popup's "Change it" goes, for the account its leaked
// master password notice was about (DESIGN.md, "Master password rules (D47.3)").

import { Injector } from "@angular/core";
import { Router } from "@angular/router";
import { ReplaySubject } from "rxjs";

import { KeykeeperMasterPasswordLeakedNoticeService } from "@bitwarden/angular/auth/keykeeper/master-password-leaked/master-password-leaked-notice.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { UserId } from "@bitwarden/common/types/guid";

import { AuthExtensionRoute } from "../../auth/popup/constants/auth-extension-route.constant";
import { BrowserApi } from "../../platform/browser/browser-api";

import { keykeeperChangeMasterPassword } from "./change-master-password";

const ANA = "ana-user-id" as UserId;
const BEN = "ben-user-id" as UserId;

describe("the popup's Change it, for a leaked master password", () => {
  let shown: { userId: UserId; unlocked: boolean };
  let flag: (on: boolean) => void;
  let environment$: ReplaySubject<Environment>;
  let navigate: jest.Mock;
  let newTab: jest.SpyInstance;
  let injector: Injector;

  beforeEach(() => {
    shown = { userId: ANA, unlocked: true };
    environment$ = new ReplaySubject<Environment>(1);
    navigate = jest.fn().mockResolvedValue(true);
    newTab = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(undefined as never);
    const services = new Map<unknown, unknown>([
      [
        KeykeeperMasterPasswordLeakedNoticeService,
        {
          stillShown: async (userId: UserId) => shown.userId === userId && shown.unlocked,
        },
      ],
      [
        ConfigService,
        { getFeatureFlag: () => new Promise<boolean>((resolve) => (flag = resolve)) },
      ],
      [EnvironmentService, { environment$ }],
      [Router, { navigate }],
    ]);
    injector = { get: (token: unknown) => services.get(token) } as Injector;
  });

  afterEach(() => newTab.mockRestore());

  const vault = { getWebVaultUrl: () => "https://vault.example.test" } as Environment;

  /** Ana's Change it, with `meanwhile` happening while it waits at `at`. */
  async function changeIt(own: boolean, at: "flag" | "environment", meanwhile: () => void) {
    const going = keykeeperChangeMasterPassword(injector, ANA);
    if (at === "flag") {
      meanwhile();
    }
    flag(own);
    for (let i = 0; i < 3; i++) {
      await Promise.resolve();
    }
    if (at === "environment") {
      meanwhile();
    }
    environment$.next(vault);
    await going;
  }

  it("goes to the extension's own page, or the web vault's, for the account still shown", async () => {
    await changeIt(true, "flag", () => {});
    expect(navigate).toHaveBeenCalledWith(["/" + AuthExtensionRoute.SettingsPassword]);
    await changeIt(false, "environment", () => {});
    expect(newTab).toHaveBeenCalledWith("https://vault.example.test/#/settings/security/password");
  });

  for (const [what, meanwhile] of [
    ["another account is switched to", () => (shown.userId = BEN)],
    ["it's locked", () => (shown.unlocked = false)],
  ] as const) {
    it(`goes nowhere when ${what} while it waits to know which page`, async () => {
      await changeIt(true, "flag", meanwhile);
      await changeIt(false, "flag", meanwhile);
      expect(navigate).not.toHaveBeenCalled();
      expect(newTab).not.toHaveBeenCalled();
    });

    it(`opens no web vault tab when ${what} while it waits for the server's address`, async () => {
      await changeIt(false, "environment", meanwhile);
      expect(newTab).not.toHaveBeenCalled();
    });
  }
});
