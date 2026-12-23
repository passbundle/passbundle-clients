// Keykeeper: after "This wasn't me", the next unlock or sign-in with the
// master password asks for a new one before the vault opens (DESIGN.md,
// "Sign-in history and 'This wasn't me'"), and only while the server marks
// the account.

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

  it("never throws: what went wrong is logged", async () => {
    await states.setUserState(KEYKEEPER_MUST_CHANGE_PASSWORD, true, ANA);
    masterPasswordService.setForceSetPasswordReason.mockRejectedValue(new Error("disk full"));

    await expect(service.askIfMarked(ANA, false)).resolves.toBe(false);
    expect(logService.error).toHaveBeenCalled();
  });
});
