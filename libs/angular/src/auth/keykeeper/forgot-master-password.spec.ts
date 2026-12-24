// Keykeeper: "Forgot your master password?" from the sign-in page and the
// lock screen (DESIGN.md, "The recovery code (D47.1)", "Using it", step 1).

import { Router } from "@angular/router";
import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ClientType } from "@bitwarden/common/enums";
import { Environment } from "@bitwarden/common/platform/abstractions/environment.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserId } from "@bitwarden/common/types/guid";

import {
  keykeeperForgotMasterPasswordFromLock,
  keykeeperForgotMasterPasswordUrl,
  keykeeperOpenForgotMasterPassword,
} from "./forgot-master-password";

describe("Keykeeper: Forgot your master password?", () => {
  const calls: string[] = [];
  const router = mock<Router>();
  const platformUtilsService = mock<PlatformUtilsService>();
  const messagingService = mock<MessagingService>();
  const logOut = jest.fn(async (_userId: UserId) => {
    calls.push("logOut");
  });
  const env = mock<Environment>();
  const environmentService = { environment$: new BehaviorSubject<Environment>(env) };
  const deps = (clientType: ClientType) => ({
    clientType,
    router,
    platformUtilsService,
    environmentService,
    messagingService,
    logOut,
  });

  beforeEach(() => {
    calls.length = 0;
    jest.clearAllMocks();
    env.getWebVaultUrl.mockReturnValue("https://vault.example.test");
    router.navigate.mockImplementation(async () => {
      calls.push("navigate");
      return true;
    });
    platformUtilsService.launchUri.mockImplementation(() => {
      calls.push("launch");
    });
    messagingService.send.mockImplementation(() => {
      calls.push("message");
    });
  });

  it("opens the web vault's page with the email", async () => {
    await keykeeperOpenForgotMasterPassword(" ana@example.test ", deps(ClientType.Web));

    expect(router.navigate).toHaveBeenCalledWith(["/keykeeper-recovery"], {
      queryParams: { email: "ana@example.test" },
    });
    expect(platformUtilsService.launchUri).not.toHaveBeenCalled();
  });

  it("opens the web vault's page in a new tab from the extension", async () => {
    await keykeeperOpenForgotMasterPassword("ana+1@example.test", deps(ClientType.Browser));

    expect(platformUtilsService.launchUri).toHaveBeenCalledWith(
      "https://vault.example.test/#/keykeeper-recovery?email=ana%2B1%40example.test",
    );
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("makes the address without an email or a doubled slash", () => {
    expect(keykeeperForgotMasterPasswordUrl("https://vault.example.test/", "")).toBe(
      "https://vault.example.test/#/keykeeper-recovery",
    );
  });

  describe("from the lock screen", () => {
    const account = { id: "user-1" as UserId, email: "ana@example.test" };

    it("in the web vault, goes to the page, then signs out without going elsewhere", async () => {
      await keykeeperForgotMasterPasswordFromLock(account, deps(ClientType.Web));

      expect(calls).toEqual(["navigate", "message"]);
      expect(router.navigate).toHaveBeenCalledWith(["/keykeeper-recovery"], {
        queryParams: { email: "ana@example.test" },
      });
      expect(messagingService.send).toHaveBeenCalledWith("logout", {
        userId: "user-1",
        logoutReason: "userInitiated",
        redirect: false,
      });
      expect(logOut).not.toHaveBeenCalled();
    });

    it("in the web vault, stays signed in if the page couldn't open", async () => {
      router.navigate.mockResolvedValueOnce(false);

      await keykeeperForgotMasterPasswordFromLock(account, deps(ClientType.Web));

      expect(messagingService.send).not.toHaveBeenCalled();
    });

    it("in the extension, signs out first, then opens the web vault's page", async () => {
      await keykeeperForgotMasterPasswordFromLock(account, deps(ClientType.Browser));

      expect(calls).toEqual(["logOut", "launch", "navigate"]);
      expect(logOut).toHaveBeenCalledWith("user-1");
      expect(platformUtilsService.launchUri).toHaveBeenCalledWith(
        "https://vault.example.test/#/keykeeper-recovery?email=ana%40example.test",
      );
      expect(router.navigate).toHaveBeenCalledWith(["/"]);
    });
  });
});
