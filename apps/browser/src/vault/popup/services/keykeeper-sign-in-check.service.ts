// Keykeeper: "Check sign-in", the popup's half (DESIGN.md, "Assisted password
// change", "Check sign-in"). The background opens the tab and does the check;
// the popup asks for the master password if the item asks for it, and asks
// the background to start, saying why not when it can't.

import { inject, Injectable } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { map, Observable, of, switchMap } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { allowedIn } from "@bitwarden/common/vault/keykeeper/password-change";
import {
  mayCheckSignIn,
  SIGN_IN_CHECKS,
  SignInCheckRecord,
} from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { ToastService } from "@bitwarden/components";
import { KeykeeperSignInCheckService, PasswordRepromptService } from "@bitwarden/vault";

import {
  CheckAnswer,
  CheckRefusal,
  SIGN_IN_CHECK_START,
} from "../../../autofill/keykeeper/sign-in-check/sign-in-check-messages";
import { BrowserApi } from "../../../platform/browser/browser-api";
import BrowserPopupUtils from "../../../platform/browser/browser-popup-utils";

/** Why it didn't start, in words. */
export const CHECK_REFUSALS: Record<CheckRefusal, string> = {
  running: "keykeeperSignInCheckNotStartedRunning",
  notAllowed: "keykeeperPasswordChangeNotStartedNotAllowed",
  noWebsite: "keykeeperPasswordChangeNotStartedNoWebsite",
  locked: "keykeeperPasswordChangeNotStartedLocked",
  reprompt: "keykeeperPasswordChangeNotStartedReprompt",
  recent: "keykeeperSignInCheckWaitRecent",
  failedUnchanged: "keykeeperSignInCheckWaitFailed",
};

@Injectable()
export class BrowserSignInCheckService extends KeykeeperSignInCheckService {
  private readonly organizationService = inject(OrganizationService);
  private readonly i18nService = inject(I18nService);
  private readonly passwordRepromptService = inject(PasswordRepromptService);
  private readonly toastService = inject(ToastService);
  private readonly stateProvider = inject(StateProvider);
  private readonly accountService = inject(AccountService);
  private readonly organizations = toSignal(
    this.accountService.activeAccount$.pipe(
      switchMap((account) =>
        account == null ? of([]) : this.organizationService.organizations$(account.id),
      ),
    ),
    { initialValue: [] },
  );

  available(cipher: CipherView): boolean {
    return mayCheckSignIn(cipher, allowedIn(this.organizations()));
  }

  /** The item's last check in this browser, for the account. */
  lastCheck$(cipherId: string): Observable<SignInCheckRecord | null> {
    return this.accountService.activeAccount$.pipe(
      switchMap((account) =>
        account == null
          ? of(null)
          : this.stateProvider
              .getUser(account.id, SIGN_IN_CHECKS)
              .state$.pipe(map((checks) => checks?.[cipherId] ?? null)),
      ),
    );
  }

  async check(cipher: CipherView): Promise<boolean> {
    if (!this.available(cipher)) {
      return false;
    }
    if (!(await this.passwordRepromptService.passwordRepromptCheck(cipher))) {
      return false;
    }
    // The new tab takes focus, which can close the popup before any answer,
    // so the background does everything and the popup only asks.
    const answer = await BrowserApi.sendMessageWithResponse<{ result?: CheckAnswer }>(
      SIGN_IN_CHECK_START,
      { cipherId: cipher.id, repromptPassed: true },
    );
    const result = answer?.result;
    if (result?.started) {
      if (BrowserPopupUtils.inPopout(window)) {
        window.close();
      } else if (BrowserPopupUtils.inPopup(window)) {
        BrowserApi.closePopup(window);
      }
      return true;
    }
    const reason: CheckRefusal = result?.started === false ? result.reason : "notAllowed";
    this.toastService.showToast({
      variant: "error",
      message: this.i18nService.t(CHECK_REFUSALS[reason] ?? CHECK_REFUSALS.notAllowed),
    });
    return false;
  }
}
