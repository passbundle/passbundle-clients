import { inject, Injectable } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { Observable, of, switchMap } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { allowedIn } from "@bitwarden/common/vault/keykeeper/password-change";
import {
  HandOffRefusal,
  readHandOffAnswer,
  SIGN_IN_CHECK_HAND_OFF,
  SIGN_IN_CHECK_HAND_OFF_ANSWER,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { mayCheckSignIn, SignInCheckRecord } from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { ToastService } from "@bitwarden/components";
import { KeykeeperSignInCheckService } from "@bitwarden/vault";

import {
  HAND_OFF_REFUSAL_WORDS,
  HAND_OFF_WAIT_MS,
  KeykeeperPasswordChangeHandOffService,
} from "./password-change-hand-off.service";

/**
 * Keykeeper: "Check sign-in" in the web vault's item view (DESIGN.md,
 * "Assisted password change", "Check sign-in"). The web vault can't sign in
 * to a site; the browser extension in this browser can. This hands it the
 * login's id, as Change on the site does, and the extension opens its own
 * page, where the person presses Check sign-in. When the extension isn't
 * there, or can't take it, the person is told why.
 */
@Injectable()
export class WebSignInCheckService extends KeykeeperSignInCheckService {
  private readonly handOffService = inject(KeykeeperPasswordChangeHandOffService);
  private readonly i18nService = inject(I18nService);
  private readonly organizationService = inject(OrganizationService);
  private readonly toastService = inject(ToastService);
  private readonly organizations = toSignal(
    inject(AccountService).activeAccount$.pipe(
      switchMap((account) =>
        account == null ? of([]) : this.organizationService.organizations$(account.id),
      ),
    ),
    { initialValue: [] },
  );

  available(cipher: CipherView): boolean {
    return mayCheckSignIn(cipher, allowedIn(this.organizations()));
  }

  /**
   * The web vault doesn't know the last check yet: the extension keeps it in
   * its browser until the synced "last used" map holds it.
   */
  lastCheck$(_cipherId: string): Observable<SignInCheckRecord | null> {
    return of(null);
  }

  async check(cipher: CipherView): Promise<boolean> {
    const answer = readHandOffAnswer(
      await this.handOffService.askExtension(
        SIGN_IN_CHECK_HAND_OFF,
        SIGN_IN_CHECK_HAND_OFF_ANSWER,
        { cipherId: cipher.id },
        HAND_OFF_WAIT_MS,
      ),
    );
    if (answer?.handedOver) {
      this.toastService.showToast({
        variant: "success",
        message: this.i18nService.t("keykeeperSignInCheckHandedOver"),
      });
      return true;
    }
    // Narrowed by its own field: a refusal names why; no answer is "didn't answer".
    const reason: HandOffRefusal | "noAnswer" =
      answer != null && answer.handedOver === false ? answer.reason : "noAnswer";
    this.toastService.showToast({
      variant: "error",
      message: this.i18nService.t(HAND_OFF_REFUSAL_WORDS[reason]),
    });
    return false;
  }
}
