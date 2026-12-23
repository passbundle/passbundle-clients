import { MockProxy, mock } from "jest-mock-extended";

import { SsoLoginServiceAbstraction } from "@bitwarden/common/auth/abstractions/sso-login.service.abstraction";
import { KeykeeperKeptRecoveries } from "@bitwarden/common/auth/keykeeper/kept-recovery";
import { KeykeeperMustChangePassword } from "@bitwarden/common/auth/keykeeper/must-change-password";
import { EncryptedMigrator } from "@bitwarden/common/key-management/encrypted-migrator/encrypted-migrator.abstraction";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { SyncService } from "@bitwarden/common/platform/sync";
import { UserId } from "@bitwarden/common/types/guid";
import {
  KeykeeperSigningKeyCheck,
  UserAsymmetricKeysRegenerationService,
} from "@bitwarden/key-management";

import { LoginEmailService } from "../login-email/login-email.service";

import { DefaultLoginSuccessHandlerService } from "./default-login-success-handler.service";

describe("DefaultLoginSuccessHandlerService", () => {
  let service: DefaultLoginSuccessHandlerService;

  let loginEmailService: MockProxy<LoginEmailService>;
  let ssoLoginService: MockProxy<SsoLoginServiceAbstraction>;
  let syncService: MockProxy<SyncService>;
  let userAsymmetricKeysRegenerationService: MockProxy<UserAsymmetricKeysRegenerationService>;
  let encryptedMigrator: MockProxy<EncryptedMigrator>;

  const userId = "USER_ID" as UserId;
  const testEmail = "test@bitwarden.com";

  beforeEach(() => {
    loginEmailService = mock<LoginEmailService>();
    ssoLoginService = mock<SsoLoginServiceAbstraction>();
    syncService = mock<SyncService>();
    userAsymmetricKeysRegenerationService = mock<UserAsymmetricKeysRegenerationService>();
    encryptedMigrator = mock<EncryptedMigrator>();

    service = new DefaultLoginSuccessHandlerService(
      loginEmailService,
      ssoLoginService,
      syncService,
      userAsymmetricKeysRegenerationService,
      encryptedMigrator,
    );

    syncService.fullSync.mockResolvedValue(true);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("run", () => {
    it("should call required services on successful login", async () => {
      await service.run(userId, null);

      expect(syncService.fullSync).toHaveBeenCalledWith(true, { skipTokenRefresh: true });
      expect(userAsymmetricKeysRegenerationService.regenerateIfNeeded).toHaveBeenCalledWith(userId);
      expect(loginEmailService.clearLoginEmail).toHaveBeenCalled();
    });

    it("should get SSO email", async () => {
      await service.run(userId, null);

      expect(ssoLoginService.getSsoEmail).toHaveBeenCalled();
    });

    describe("given SSO email is not found", () => {
      beforeEach(() => {
        ssoLoginService.getSsoEmail.mockResolvedValue(null);
      });

      it("should not call updateSsoRequiredCache() and clearSsoEmail()", async () => {
        await service.run(userId, null);

        expect(ssoLoginService.updateSsoRequiredCache).not.toHaveBeenCalled();
        expect(ssoLoginService.clearSsoEmail).not.toHaveBeenCalled();
      });
    });

    describe("given SSO email is found", () => {
      beforeEach(() => {
        ssoLoginService.getSsoEmail.mockResolvedValue(testEmail);
      });

      it("should call updateSsoRequiredCache() and clearSsoEmail()", async () => {
        await service.run(userId, null);

        expect(ssoLoginService.updateSsoRequiredCache).toHaveBeenCalledWith(testEmail, userId);
        expect(ssoLoginService.clearSsoEmail).toHaveBeenCalled();
      });
    });
  });

  // Keykeeper: a sign-in with the master password asks again about one the
  // breach check couldn't reach when it was set (DESIGN.md, "Master password
  // rules (D47.3)").
  describe("asking again about the master password", () => {
    let recheck: MockProxy<KeykeeperMasterPasswordRecheck>;

    beforeEach(() => {
      recheck = mock<KeykeeperMasterPasswordRecheck>();
      recheck.recheck.mockReturnValue(new Promise(() => {}));
      service = new DefaultLoginSuccessHandlerService(
        loginEmailService,
        ssoLoginService,
        syncService,
        userAsymmetricKeysRegenerationService,
        encryptedMigrator,
        recheck,
      );
    });

    it("asks with the master password, without waiting for the answer", async () => {
      await service.run(userId, "seven owls hum softly at dawn");

      expect(recheck.recheck).toHaveBeenCalledWith(userId, "seven owls hum softly at dawn");
    });

    it("after a sign-in without the master password, only takes over a new account's mark", async () => {
      await service.run(userId, null);

      expect(recheck.recheck).toHaveBeenCalledWith(userId, null);
    });
  });

  // Keykeeper: registers or compares the user key's signing key at every
  // sign-in with the master password (DESIGN.md, "The user key's signing key").
  describe("checking the user key's signing key", () => {
    let recheck: MockProxy<KeykeeperMasterPasswordRecheck>;
    let signingKeyCheck: MockProxy<KeykeeperSigningKeyCheck>;

    beforeEach(() => {
      recheck = mock<KeykeeperMasterPasswordRecheck>();
      signingKeyCheck = mock<KeykeeperSigningKeyCheck>();
      service = new DefaultLoginSuccessHandlerService(
        loginEmailService,
        ssoLoginService,
        syncService,
        userAsymmetricKeysRegenerationService,
        encryptedMigrator,
        recheck,
        signingKeyCheck,
      );
    });

    it("checks with the user id and master password, without waiting when slow", async () => {
      signingKeyCheck.check.mockReturnValue(new Promise(() => {}));

      await service.run(userId, "seven owls hum softly at dawn");

      expect(signingKeyCheck.check).toHaveBeenCalledWith(userId, "seven owls hum softly at dawn");
    });

    it("does not check on a sign-in without a master password", async () => {
      await service.run(userId, null);
      await service.run(userId, "");

      expect(signingKeyCheck.check).not.toHaveBeenCalled();
    });

    it("does not fail or hold up the sign-in when the check rejects", async () => {
      signingKeyCheck.check.mockRejectedValue(new Error("offline"));

      await expect(service.run(userId, "seven owls hum softly at dawn")).resolves.toBeUndefined();

      expect(signingKeyCheck.check).toHaveBeenCalledWith(userId, "seven owls hum softly at dawn");
      expect(syncService.fullSync).toHaveBeenCalledWith(true, { skipTokenRefresh: true });
    });
  });

  // Keykeeper: after "This wasn't me", every sign-in asks for a new master
  // password before the vault opens (DESIGN.md, "Sign-in history and 'This
  // wasn't me'").
  describe("a new master password after This wasn't me", () => {
    let mustChange: MockProxy<KeykeeperMustChangePassword>;

    beforeEach(() => {
      mustChange = mock<KeykeeperMustChangePassword>();
      mustChange.askIfMarked.mockResolvedValue(true);
      service = new DefaultLoginSuccessHandlerService(
        loginEmailService,
        ssoLoginService,
        syncService,
        userAsymmetricKeysRegenerationService,
        encryptedMigrator,
        undefined,
        undefined,
        mustChange,
      );
    });

    it("asks by the sync just made, after a sign-in with the master password", async () => {
      syncService.fullSync.mockImplementation(async () => {
        expect(mustChange.askIfMarked).not.toHaveBeenCalled();
        return true;
      });

      await service.run(userId, "seven owls hum softly at dawn");

      expect(syncService.fullSync).toHaveBeenCalledWith(true, { skipTokenRefresh: true });
      expect(mustChange.askIfMarked).toHaveBeenCalledWith(userId, false);
    });

    // Review RW-R2: single sign-on and another device's approval open the
    // vault too, so they ask as well; the change password page asks for the
    // current master password itself.
    it("asks after a sign-in without the master password too", async () => {
      await service.run(userId, null);
      await service.run(userId, "");

      expect(mustChange.askIfMarked).toHaveBeenCalledTimes(2);
      expect(mustChange.askIfMarked).toHaveBeenNthCalledWith(1, userId, false);
      expect(mustChange.askIfMarked).toHaveBeenNthCalledWith(2, userId, false);
    });
  });
  // Keykeeper: a sign-in to an account forgets a recovery this device kept for
  // its email on this server, with what its release gave (DESIGN.md, "The
  // recovery code (D47.1)", "Using it", step 5).
  describe("a recovery kept for the account", () => {
    let keptRecoveries: MockProxy<KeykeeperKeptRecoveries>;

    beforeEach(() => {
      keptRecoveries = mock<KeykeeperKeptRecoveries>();
      keptRecoveries.forgetAccount.mockResolvedValue(undefined);
      service = new DefaultLoginSuccessHandlerService(
        loginEmailService,
        ssoLoginService,
        syncService,
        userAsymmetricKeysRegenerationService,
        encryptedMigrator,
        undefined,
        undefined,
        undefined,
        keptRecoveries,
      );
    });

    it("is forgotten at any sign-in to it", async () => {
      await service.run(userId, null);

      expect(keptRecoveries.forgetAccount).toHaveBeenCalledWith(userId);
    });

    it("doesn't hold the sign-in up when it can't be forgotten now", async () => {
      keptRecoveries.forgetAccount.mockRejectedValue(new Error("storage"));

      await expect(service.run(userId, "seven owls hum softly at dawn")).resolves.toBeUndefined();
      expect(syncService.fullSync).toHaveBeenCalled();
    });
  });
});
