// Keykeeper: the key change dialog's key change in the web vault (DESIGN.md,
// "A key change makes a new code" (R1) and "A key change carries the new one"
// (H3)), through the same UserKeyRotationService the change of master password
// uses, with the master password kept. That's the one that makes the new user
// key itself, so it can show the new recovery code's sheet for it and send the
// code and the new signing key in the key change's own request
// (KeykeeperKeyChangeRecovery). The dialog has checked the master password.

import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { UserId } from "@bitwarden/common/types/guid";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";
import { KeykeeperPlainKeyChange } from "@bitwarden/key-management-ui";

import { UserKeyRotationService } from "../../key-management/key-rotation/user-key-rotation.service";

@Injectable({ providedIn: "root" })
export class KeykeeperWebPlainKeyChange extends KeykeeperPlainKeyChange {
  private readonly accountService = inject(AccountService);
  private readonly authService = inject(AuthService);
  private readonly syncService = inject(SyncService);
  private readonly userKeyRotationService = inject(UserKeyRotationService);

  /**
   * True once the server saved the change, which signs this device out; false
   * when the person said no to a trust prompt, which changes nothing and
   * leaves the dialog open, as upstream's does.
   */
  async changeKey(masterPassword: string, userId: UserId): Promise<boolean> {
    const account = await firstValueFrom(this.accountService.activeAccount$);
    if (account == null || account.id !== userId) {
      throw new Error("Only the account that's open here can change its key.");
    }
    // Everything the server has must be in the change, as when the master password changes with it.
    await this.syncService.fullSync(true);
    await this.userKeyRotationService.rotateUserKeyMasterPasswordAndEncryptedData(
      masterPassword,
      masterPassword,
      account,
    );
    const status = await firstValueFrom(this.authService.authStatusFor$(userId));
    return status === AuthenticationStatus.LoggedOut;
  }
}
