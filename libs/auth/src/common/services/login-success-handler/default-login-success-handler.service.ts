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

import { LoginSuccessHandlerService } from "../../abstractions/login-success-handler.service";
import { LoginEmailService } from "../login-email/login-email.service";

export class DefaultLoginSuccessHandlerService implements LoginSuccessHandlerService {
  constructor(
    private loginEmailService: LoginEmailService,
    private ssoLoginService: SsoLoginServiceAbstraction,
    private syncService: SyncService,
    private userAsymmetricKeysRegenerationService: UserAsymmetricKeysRegenerationService,
    private encryptedMigrator: EncryptedMigrator,
    // Keykeeper: asks again about a master password the breach check couldn't
    // reach when it was set (DESIGN.md, "Master password rules (D47.3)").
    private keykeeperRecheck?: KeykeeperMasterPasswordRecheck,
    // Keykeeper: registers or compares the user key's signing key at every
    // sign-in with the master password (DESIGN.md, "The user key's signing key").
    private keykeeperSigningKeyCheck?: KeykeeperSigningKeyCheck,
    // Keykeeper: after "This wasn't me", every sign-in asks for a new master
    // password before the vault opens (DESIGN.md, "Sign-in history and 'This
    // wasn't me'").
    private keykeeperMustChangePassword?: KeykeeperMustChangePassword,
    // Keykeeper: a sign-in to an account forgets any recovery this device kept
    // for its email on this server, and what its release gave (DESIGN.md,
    // "The recovery code (D47.1)", "Using it", step 5).
    private keykeeperKeptRecoveries?: KeykeeperKeptRecoveries,
  ) {}

  async run(userId: UserId, masterPassword: string | null): Promise<void> {
    // Keykeeper: got in, so a recovery kept here for this account isn't
    // needed, and nothing its release gave stays.
    try {
      await this.keykeeperKeptRecoveries?.forgetAccount(userId);
    } catch {
      // The next recovery page or app start sweeps it by its end.
    }
    await this.syncService.fullSync(true, { skipTokenRefresh: true });
    // Keykeeper: by the sync just made, any sign-in to an account "This
    // wasn't me" marked (the master password, single sign-on, another
    // device's approval) goes to the change password page before the vault
    // opens, which asks for the current master password itself
    // (KeykeeperMustChangePassword).
    if (this.keykeeperMustChangePassword != null) {
      await this.keykeeperMustChangePassword.askIfMarked(userId, false);
    }
    await this.userAsymmetricKeysRegenerationService.regenerateIfNeeded(userId);
    await this.loginEmailService.clearLoginEmail();
    try {
      await this.encryptedMigrator.runMigrations(userId, masterPassword);
    } catch {
      // Don't block login success on migration failure
    }

    const ssoLoginEmail = await this.ssoLoginService.getSsoEmail();
    if (ssoLoginEmail) {
      await this.ssoLoginService.updateSsoRequiredCache(ssoLoginEmail, userId);
      await this.ssoLoginService.clearSsoEmail();
    }

    // Keykeeper: a sign-in with the master password is an unlock with it. A
    // password set here that the breach check couldn't reach is asked about
    // again now, without holding the sign-in up; a match leaves the vault a
    // notice (KeykeeperMasterPasswordLeakedNoticeService). Any sign-in, two-step
    // login's too, first takes over a new account's mark made on this device.
    if (this.keykeeperRecheck != null) {
      void this.keykeeperRecheck.recheck(userId, masterPassword);
    }

    // Keykeeper: registers the user key's signing key at the first sign-in
    // with the master password, and compares it with the stored one at every
    // later sign-in with it (DESIGN.md, "The user key's signing key").
    if (this.keykeeperSigningKeyCheck != null && masterPassword != null && masterPassword !== "") {
      void this.keykeeperSigningKeyCheck.check(userId, masterPassword)?.catch(() => {});
    }
  }
}
