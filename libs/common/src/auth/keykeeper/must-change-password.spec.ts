// Keykeeper: after "This wasn't me", the next unlock or sign-in asks for a
// new master password before the vault opens, the never-lock key's at the
// app's start included (DESIGN.md, "Sign-in history and 'This wasn't me'"),
// and only while the server marks the account.

import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom } from "rxjs";

import { FakeStateProvider, mockAccountServiceWith } from "../../../spec";
import { ApiService } from "../../abstractions/api.service";
import { InternalMasterPasswordServiceAbstraction } from "../../key-management/master-password/abstractions/master-password.service.abstraction";
import { LogService } from "../../platform/abstractions/log.service";
import { UserId } from "../../types/guid";
import { ForceSetPasswordReason } from "../models/domain/force-set-password-reason";

import {
  KEYKEEPER_MUST_CHANGE_PASSWORD,
  KeykeeperMustChangePassword,
} from "./must-change-password";

const ANA = "ana-user-id" as UserId;

describe("KeykeeperMustChangePassword", () => {
  let api: MockProxy<ApiService>;
  let states: FakeStateProvider;
  let masterPasswordService: MockProxy<InternalMasterPasswordServiceAbstraction>;
  let logService: MockProxy<LogService>;
  let service: KeykeeperMustChangePassword;

  beforeEach(() => {
    api = mock<ApiService>();
    states = new FakeStateProvider(mockAccountServiceWith(ANA));
    masterPasswordService = mock<InternalMasterPasswordServiceAbstraction>();
    logService = mock<LogService>();
    service = new KeykeeperMustChangePassword(api, states, masterPasswordService, logService);
  });

  describe("at an unlock (asking the server)", () => {
    it("asks for a new master password when the profile says so, and keeps it", async () => {
      api.send.mockResolvedValue({ id: ANA, keykeeperMustChangePassword: true });

      expect(await service.askIfMarked(ANA, true)).toBe(true);

      expect(api.send).toHaveBeenCalledWith("GET", "/accounts/profile", null, ANA, true);
      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledWith(
        ForceSetPasswordReason.WeakMasterPassword,
        ANA,
      );
      expect(await firstValueFrom(service.marked$(ANA))).toBe(true);
    });

    it.each([false, undefined])(
      "asks nothing when the profile says %s, even after an older sync said yes",
      async (said) => {
        await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, true, ANA);
        api.send.mockResolvedValue({ id: ANA, keykeeperMustChangePassword: said });

        expect(await service.askIfMarked(ANA, true)).toBe(false);

        expect(masterPasswordService.setForceSetPasswordReason).not.toHaveBeenCalled();
        expect(await firstValueFrom(service.marked$(ANA))).toBe(false);
      },
    );

    it("takes the path for a master password their organization gave them when the profile says so", async () => {
      api.send.mockResolvedValue({
        id: ANA,
        keykeeperMustChangePassword: true,
        forcePasswordReset: true,
      });

      expect(await service.askIfMarked(ANA, true)).toBe(true);

      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledTimes(1);
      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledWith(
        ForceSetPasswordReason.AdminForcePasswordReset,
        ANA,
      );
    });

    it("reads the PascalCase field too", async () => {
      api.send.mockResolvedValue({ Id: ANA, KeykeeperMustChangePassword: true });

      expect(await service.askIfMarked(ANA, true)).toBe(true);
    });

    it("goes by the last sync when the server can't be reached", async () => {
      await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, true, ANA);
      api.send.mockRejectedValue(new TypeError("Failed to fetch"));

      expect(await service.askIfMarked(ANA, true)).toBe(true);

      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledWith(
        ForceSetPasswordReason.WeakMasterPassword,
        ANA,
      );
      expect(logService.warning).toHaveBeenCalled();
    });
  });

  describe("at a sign-in (by the sync just made)", () => {
    it("asks for a new master password when the sync kept the mark, without asking the server", async () => {
      await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, true, ANA);

      expect(await service.askIfMarked(ANA, false)).toBe(true);

      expect(api.send).not.toHaveBeenCalled();
      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledWith(
        ForceSetPasswordReason.WeakMasterPassword,
        ANA,
      );
    });

    it("asks nothing when the account isn't marked", async () => {
      await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, false, ANA);

      expect(await service.askIfMarked(ANA, false)).toBe(false);
      expect(masterPasswordService.setForceSetPasswordReason).not.toHaveBeenCalled();
    });

    it("asks nothing when nothing was ever kept", async () => {
      expect(await service.askIfMarked(ANA, false)).toBe(false);
      expect(masterPasswordService.setForceSetPasswordReason).not.toHaveBeenCalled();
    });
  });

  describe("after the never-lock key opened the vault at the app's start", () => {
    // "Never" as the vault timeout: the vault opens with no lock screen, so
    // nothing else asks there.
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("asks for a new master password at once by what this device last heard", async () => {
      await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, true, ANA);

      await service.askAfterNeverLockUnlock(ANA);

      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledWith(
        ForceSetPasswordReason.WeakMasterPassword,
        ANA,
      );
      expect(api.send).not.toHaveBeenCalled();
    });

    it("then asks the server without holding the start up, and asks for a new one when it says so", async () => {
      let answer: (profile: unknown) => void = () => {};
      api.send.mockReturnValue(new Promise((resolve) => (answer = resolve)));

      // Back before the server has answered.
      await service.askAfterNeverLockUnlock(ANA);

      expect(api.send).toHaveBeenCalledWith("GET", "/accounts/profile", null, ANA, true);
      expect(masterPasswordService.setForceSetPasswordReason).not.toHaveBeenCalled();
      answer({ id: ANA, keykeeperMustChangePassword: true });
      await flush();
      await flush();
      expect(masterPasswordService.setForceSetPasswordReason).toHaveBeenCalledWith(
        ForceSetPasswordReason.WeakMasterPassword,
        ANA,
      );
      expect(await firstValueFrom(service.marked$(ANA))).toBe(true);
    });

    it("asks nothing when neither says so, or when the server can't be reached", async () => {
      api.send.mockResolvedValueOnce({ id: ANA, keykeeperMustChangePassword: false });
      await service.askAfterNeverLockUnlock(ANA);
      await flush();
      await flush();

      api.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      await expect(service.askAfterNeverLockUnlock(ANA)).resolves.toBeUndefined();
      await flush();
      await flush();

      expect(masterPasswordService.setForceSetPasswordReason).not.toHaveBeenCalled();
      expect(logService.warning).toHaveBeenCalled();
    });
  });

  it("never throws: what went wrong is logged", async () => {
    await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, true, ANA);
    masterPasswordService.setForceSetPasswordReason.mockRejectedValue(new Error("disk full"));

    await expect(service.askIfMarked(ANA, false)).resolves.toBe(false);
    expect(logService.error).toHaveBeenCalled();
  });
});
