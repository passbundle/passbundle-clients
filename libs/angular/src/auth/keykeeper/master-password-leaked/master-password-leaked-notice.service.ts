import { Injectable, OnDestroy } from "@angular/core";
import {
  BehaviorSubject,
  combineLatest,
  exhaustMap,
  filter,
  firstValueFrom,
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
 * One at a time: after each closes, what's due is looked at again, so another
 * account switched to meanwhile gets its own; and Change it goes only while
 * the account it was about is still the unlocked one shown.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperMasterPasswordLeakedNoticeService implements OnDestroy {
  private subscription: Subscription | null = null;
  /** Nudged after each notice closes, so what's due now is looked at again. */
  private readonly closed$ = new BehaviorSubject<void>(undefined);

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
      .pipe(exhaustMap((due) => from(this.show(due.userId, due.revision, changeIt))))
      .subscribe();
  }

  ngOnDestroy() {
    this.subscription?.unsubscribe();
    this.subscription = null;
  }

  /** The unlocked account whose notice is waiting, and for which password, each time one is. */
  private due$(): Observable<{ userId: UserId; revision: string | null }> {
    return combineLatest([
      this.accountService.activeAccount$,
      this.authService.activeAccountStatus$,
      this.closed$,
    ]).pipe(
      switchMap(([account, status]) =>
        account == null || status !== AuthenticationStatus.Unlocked
          ? of(null)
          : this.recheck
              .leakedRevision$(account.id)
              .pipe(
                map((revision) =>
                  revision === undefined ? null : { userId: account.id, revision },
                ),
              ),
      ),
      filter((due): due is { userId: UserId; revision: string | null } => due != null),
    );
  }

  /** Whether `userId` is still the account shown, unlocked. */
  private async stillShown(userId: UserId): Promise<boolean> {
    const [account, status] = await firstValueFrom(
      combineLatest([this.accountService.activeAccount$, this.authService.activeAccountStatus$]),
    );
    return account?.id === userId && status === AuthenticationStatus.Unlocked;
  }

  private async show(
    userId: UserId,
    revision: string | null,
    changeIt: () => Promise<unknown>,
  ): Promise<void> {
    try {
      const change = await this.dialogService.openSimpleDialog({
        title: { key: "keykeeperMasterPasswordLeakedTitle" },
        content: { key: "keykeeperMasterPasswordLeakedLater" },
        type: "warning",
        acceptButtonText: { key: "keykeeperMasterPasswordChangeIt" },
        cancelButtonText: { key: "close" },
      });
      // Said once: Close and Change it both put it away, for this password only.
      await this.recheck.clearLeaked(userId, revision);
      if (change && (await this.stillShown(userId))) {
        await changeIt();
      }
    } catch (e) {
      this.logService.error("Keykeeper: couldn't say the master password is leaked", e);
    } finally {
      // Once this one's done: another account's, if one is due now.
      setTimeout(() => this.closed$.next(), 0);
    }
  }
}
