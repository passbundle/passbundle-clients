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
 * the account it was about is still the unlocked one shown. A notice put away
 * whose putting away couldn't be written isn't said again: it's remembered
 * here, and the write is tried again each time what's due is looked at.
 */
@Injectable({ providedIn: "root" })
export class KeykeeperMasterPasswordLeakedNoticeService implements OnDestroy {
  private subscription: Subscription | null = null;
  /** Nudged after each notice closes, so what's due now is looked at again. */
  private readonly closed$ = new BehaviorSubject<void>(undefined);
  /** Notices put away whose putting away isn't written yet: the account's password, by revision. */
  private readonly putAway = new Map<UserId, string | null>();

  constructor(
    private accountService: AccountService,
    private authService: AuthService,
    private recheck: KeykeeperMasterPasswordRecheck,
    private dialogService: DialogService,
    private logService: LogService,
  ) {}

  /**
   * Watches for the notice; `changeIt` opens the page that changes the master
   * password, for the account given, and only while `stillShown` says it is.
   */
  start(changeIt: (userId: UserId) => Promise<unknown>) {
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
          : this.recheck.leakedRevision$(account.id).pipe(
              map((revision) => {
                if (revision === undefined) {
                  return null;
                }
                if (this.putAway.has(account.id) && this.putAway.get(account.id) === revision) {
                  // Put away already: only its write is still owed.
                  void this.putItAway(account.id, revision);
                  return null;
                }
                return { userId: account.id, revision };
              }),
            ),
      ),
      filter((due): due is { userId: UserId; revision: string | null } => due != null),
    );
  }

  /**
   * Whether `userId` is still the account shown, unlocked: asked by Change it
   * after its last wait, right before it goes anywhere.
   */
  async stillShown(userId: UserId): Promise<boolean> {
    const [account, status] = await firstValueFrom(
      combineLatest([this.accountService.activeAccount$, this.authService.activeAccountStatus$]),
    );
    return account?.id === userId && status === AuthenticationStatus.Unlocked;
  }

  /** Writes that this password's notice is put away; remembered here until it's written. */
  private async putItAway(userId: UserId, revision: string | null): Promise<void> {
    this.putAway.set(userId, revision);
    try {
      await this.recheck.clearLeaked(userId, revision);
      if (this.putAway.has(userId) && this.putAway.get(userId) === revision) {
        this.putAway.delete(userId);
      }
    } catch (e) {
      this.logService.error("Keykeeper: couldn't put the leaked password notice away", e);
    }
  }

  private async show(
    userId: UserId,
    revision: string | null,
    changeIt: (userId: UserId) => Promise<unknown>,
  ): Promise<void> {
    try {
      const change = await this.dialogService.openSimpleDialog({
        title: { key: "keykeeperMasterPasswordLeakedTitle" },
        content: { key: "keykeeperMasterPasswordLeakedLater" },
        type: "warning",
        acceptButtonText: { key: "keykeeperMasterPasswordChangeIt" },
        cancelButtonText: { key: "close" },
      });
      // Said once: Close and Change it both put it away, for this password
      // only, and Change it goes whether or not that could be written.
      await this.putItAway(userId, revision);
      if (change && (await this.stillShown(userId))) {
        await changeIt(userId);
      }
    } catch (e) {
      this.logService.error("Keykeeper: couldn't say the master password is leaked", e);
    } finally {
      // Once this one's done: another account's, if one is due now.
      setTimeout(() => this.closed$.next(), 0);
    }
  }
}
