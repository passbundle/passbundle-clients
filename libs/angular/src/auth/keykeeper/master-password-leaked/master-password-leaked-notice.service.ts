import { Injectable, OnDestroy } from "@angular/core";
import {
  combineLatest,
  exhaustMap,
  filter,
  from,
  map,
  Observable,
  of,
  Subscription,
  switchMap,
} from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService } from "@bitwarden/components";

/**
 * Keykeeper: says over the vault that the master password is in a list of
 * leaked passwords, when a check at an unlock found it (DESIGN.md, "Master
 * password rules (D47.3)", rule 5; KeykeeperMasterPasswordRecheck): "Your
 * master password is in a list of leaked passwords. Change it." with Change
 * it, once, while the account is unlocked. Started by the web vault's
 * InitService and the extension's popup, each with where Change it goes.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperMasterPasswordLeakedNoticeService implements OnDestroy {
  private subscription: Subscription | null = null;

  constructor(
    private accountService: AccountService,
    private authService: AuthService,
    private recheck: KeykeeperMasterPasswordRecheck,
    private dialogService: DialogService,
    private logService: LogService,
  ) {}

  /** Watches for the notice; `changeIt` opens the page that changes the master password. */
  start(changeIt: () => Promise<unknown>) {
    if (this.subscription != null) {
      return;
    }
    this.subscription = this.due$()
      .pipe(exhaustMap((userId) => from(this.show(userId, changeIt))))
      .subscribe();
  }

  ngOnDestroy() {
    this.subscription?.unsubscribe();
    this.subscription = null;
  }

  /** The unlocked account whose notice is waiting, each time one is. */
  private due$(): Observable<UserId> {
    return combineLatest([
      this.accountService.activeAccount$,
      this.authService.activeAccountStatus$,
    ]).pipe(
      switchMap(([account, status]) =>
        account == null || status !== AuthenticationStatus.Unlocked
          ? of(null)
          : this.recheck.leaked$(account.id).pipe(map((leaked) => (leaked ? account.id : null))),
      ),
      filter((userId): userId is UserId => userId != null),
    );
  }

  private async show(userId: UserId, changeIt: () => Promise<unknown>): Promise<void> {
    try {
      const change = await this.dialogService.openSimpleDialog({
        title: { key: "keykeeperMasterPasswordLeakedTitle" },
        content: { key: "keykeeperMasterPasswordLeakedLater" },
        type: "warning",
        acceptButtonText: { key: "keykeeperMasterPasswordChangeIt" },
        cancelButtonText: { key: "close" },
      });
      // Said once: Close and Change it both put it away.
      await this.recheck.clearLeaked(userId);
      if (change) {
        await changeIt();
      }
    } catch (e) {
      this.logService.error("Keykeeper: couldn't say the master password is leaked", e);
    }
  }
}
