import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { LogoutService } from "@bitwarden/auth/common";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { ProcessReloadServiceAbstraction } from "@bitwarden/common/key-management/process-reload";
import { VaultTimeoutSettingsService } from "@bitwarden/common/key-management/vault-timeout";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { SystemService } from "@bitwarden/common/platform/abstractions/system.service";
import { mockAccountServiceWith, mockAccountInfoWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { FolderService } from "@bitwarden/common/vault/abstractions/folder/folder.service.abstraction";
import { BiometricsService, KeyService } from "@bitwarden/key-management";
import { LogService } from "@bitwarden/logging";
import { StateEventRunnerService } from "@bitwarden/state";

import { LockSource } from "./lock-source.enum";
import { DefaultLockService } from "./lock.service";

describe("DefaultLockService", () => {
  const mockUser1 = "user1" as UserId;
  const mockUser2 = "user2" as UserId;
  const mockUser3 = "user3" as UserId;

  const accountService = mockAccountServiceWith(mockUser1);
  const biometricsService = mock<BiometricsService>();
  const vaultTimeoutSettingsService = mock<VaultTimeoutSettingsService>();
  const logoutService = mock<LogoutService>();
  const messagingService = mock<MessagingService>();
  const folderService = mock<FolderService>();
  const stateEventRunnerService = mock<StateEventRunnerService>();
  const cipherService = mock<CipherService>();
  const authService = mock<AuthService>();
  const systemService = mock<SystemService>();
  const processReloadService = mock<ProcessReloadServiceAbstraction>();
  const logService = mock<LogService>();
  const keyService = mock<KeyService>();
  const sut = new DefaultLockService(
    accountService,
    biometricsService,
    vaultTimeoutSettingsService,
    logoutService,
    messagingService,
    folderService,
    stateEventRunnerService,
    cipherService,
    authService,
    systemService,
    processReloadService,
    logService,
    keyService,
  );

  describe("lockAll", () => {
    const sut = new DefaultLockService(
      accountService,
      biometricsService,
      vaultTimeoutSettingsService,
      logoutService,
      messagingService,
      folderService,
      stateEventRunnerService,
      cipherService,
      authService,
      systemService,
      processReloadService,
      logService,
      keyService,
    );

    it("locks the active account last", async () => {
      await accountService.addAccount(
        mockUser2,
        mockAccountInfoWith({
          name: "name2",
          email: "email2@example.com",
        }),
      );

      await accountService.addAccount(
        mockUser3,
        mockAccountInfoWith({
          name: "name3",
          email: "name3@example.com",
        }),
      );

      const lockSpy = jest
        .spyOn(sut as unknown as { lockUser: () => Promise<void> }, "lockUser")
        .mockResolvedValue(undefined);

      await sut.lockAll(LockSource.Manual);

      // Non-Active users should be called first
      expect(lockSpy).toHaveBeenNthCalledWith(1, mockUser2, LockSource.Manual, true);
      expect(lockSpy).toHaveBeenNthCalledWith(2, mockUser3, LockSource.Manual, true);

      // Active user should be called last
      expect(lockSpy).toHaveBeenNthCalledWith(3, mockUser1, LockSource.Manual, true);
    });

    it("reloads the process once, after all users are locked", async () => {
      processReloadService.reloadProcess.mockClear();
      jest
        .spyOn(sut as unknown as { lockUser: () => Promise<void> }, "lockUser")
        .mockResolvedValue(undefined);

      await sut.lockAll(LockSource.Manual);

      expect(processReloadService.reloadProcess).toHaveBeenCalledTimes(1);
    });
  });

  describe("lock", () => {
    const userId = mockUser1;

    it("returns early if user is already logged out", async () => {
      authService.authStatusFor$.mockReturnValue(of(AuthenticationStatus.LoggedOut));
      await sut.lock(userId, LockSource.Manual);
      // Should return early, not call logoutService.logout
      expect(logoutService.logout).not.toHaveBeenCalled();
      expect(stateEventRunnerService.handleEvent).not.toHaveBeenCalled();
    });

    it("logs out if user cannot lock", async () => {
      authService.authStatusFor$.mockReturnValue(of(AuthenticationStatus.Unlocked));
      vaultTimeoutSettingsService.canLock.mockResolvedValue(false);
      await sut.lock(userId, LockSource.Manual);
      expect(logoutService.logout).toHaveBeenCalledWith(userId, "vaultTimeout");
      expect(stateEventRunnerService.handleEvent).not.toHaveBeenCalled();
    });

    it("locks user", async () => {
      authService.authStatusFor$.mockReturnValue(of(AuthenticationStatus.Locked));
      logoutService.logout.mockClear();
      vaultTimeoutSettingsService.canLock.mockResolvedValue(true);
      await sut.lock(userId, LockSource.Manual);
      expect(logoutService.logout).not.toHaveBeenCalled();
      expect(stateEventRunnerService.handleEvent).toHaveBeenCalledWith("lock", userId);
    });

    it("runs what must happen before the lock while the keys are still there, and locks even if it fails", async () => {
      const locking = new DefaultLockService(
        accountService,
        biometricsService,
        vaultTimeoutSettingsService,
        logoutService,
        messagingService,
        folderService,
        stateEventRunnerService,
        cipherService,
        authService,
        systemService,
        processReloadService,
        logService,
        keyService,
      );
      const order: string[] = [];
      locking.registerBeforeLockAction(async (who) => {
        order.push(`first ${who}`);
        throw new Error("the server isn't there");
      });
      locking.registerBeforeLockAction(async (who) => {
        order.push(`second ${who}`);
      });
      stateEventRunnerService.handleEvent.mockImplementation(async (event) => {
        order.push(event);
      });
      authService.authStatusFor$.mockReturnValue(of(AuthenticationStatus.Locked));
      vaultTimeoutSettingsService.canLock.mockResolvedValue(true);

      await locking.lock(userId, LockSource.Manual);

      expect(order).toEqual([`first ${userId}`, `second ${userId}`, "lock"]);
      stateEventRunnerService.handleEvent.mockReset();
    });

    it("runs them before signing out someone who can't lock", async () => {
      const locking = new DefaultLockService(
        accountService,
        biometricsService,
        vaultTimeoutSettingsService,
        logoutService,
        messagingService,
        folderService,
        stateEventRunnerService,
        cipherService,
        authService,
        systemService,
        processReloadService,
        logService,
        keyService,
      );
      const order: string[] = [];
      locking.registerBeforeLockAction(async () => {
        order.push("before");
      });
      logoutService.logout.mockImplementation(async () => {
        order.push("logout");
        return undefined as unknown as Awaited<ReturnType<LogoutService["logout"]>>;
      });
      authService.authStatusFor$.mockReturnValue(of(AuthenticationStatus.Unlocked));
      vaultTimeoutSettingsService.canLock.mockResolvedValue(false);

      await locking.lock(userId, LockSource.Manual);

      expect(order).toEqual(["before", "logout"]);
      logoutService.logout.mockReset();
    });
  });
});
