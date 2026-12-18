import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { toObservable, toSignal } from "@angular/core/rxjs-interop";
import { of, switchMap } from "rxjs";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  SIGN_IN_CHECK_WAIT_WORDS,
  SIGN_IN_CHECK_WORDS,
  signInCheckWait,
} from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { AsyncActionsModule, ButtonModule, TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { KeykeeperSignInCheckService } from "./sign-in-check.service";

/**
 * Keykeeper: "Check sign-in" on the item's view (DESIGN.md, "Assisted
 * password change", "Check sign-in"): the last check's result and date
 * ("Signed in fine on December 18"), and the button, or why another check
 * waits (checked within the hour, or didn't sign in with this password).
 */
@Component({
  selector: "vault-keykeeper-sign-in-check",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsyncActionsModule, ButtonModule, I18nPipe, TypographyModule],
  template: `
    @if (shown()) {
      <div class="tw-mb-4" data-testid="keykeeper-sign-in-check">
        @if (lastLine(); as line) {
          <p bitTypography="body2" class="tw-mb-1" data-testid="keykeeper-sign-in-check-last">
            {{ line }}
          </p>
        }
        @if (wait(); as reason) {
          <p
            bitTypography="body2"
            class="tw-mb-0 tw-text-muted"
            data-testid="keykeeper-sign-in-check-wait"
          >
            {{ reason | i18n }}
          </p>
        } @else {
          <button
            type="button"
            bitButton
            buttonType="secondary"
            size="small"
            [bitAction]="check"
            data-testid="keykeeper-check-sign-in"
          >
            {{ "keykeeperSignInCheck" | i18n }}
          </button>
        }
      </div>
    }
  `,
})
export class KeykeeperSignInCheckComponent {
  private readonly i18nService = inject(I18nService);
  private readonly service = inject(KeykeeperSignInCheckService, { optional: true });

  readonly cipher = input<CipherView | null | undefined>();

  /** The item's last check, as the app keeps it. */
  private readonly last = toSignal(
    toObservable(this.cipher).pipe(
      switchMap((cipher) =>
        cipher?.id == null || this.service == null ? of(null) : this.service.lastCheck$(cipher.id),
      ),
    ),
    { initialValue: null },
  );

  protected readonly shown = computed(() => {
    const cipher = this.cipher();
    return cipher != null && this.service?.available(cipher) === true;
  });

  protected readonly lastLine = computed(() => {
    const last = this.last();
    if (last == null) {
      return null;
    }
    const date = new Date(last.at).toLocaleDateString(this.i18nService.translationLocale, {
      month: "long",
      day: "numeric",
    });
    return this.i18nService.t(SIGN_IN_CHECK_WORDS[last.result], date);
  });

  protected readonly wait = computed(() => {
    const reason = signInCheckWait(this.last(), this.cipher(), new Date());
    return reason == null ? null : SIGN_IN_CHECK_WAIT_WORDS[reason];
  });

  protected readonly check = async () => {
    const cipher = this.cipher();
    if (cipher != null) {
      await this.service?.check(cipher);
    }
  };
}
