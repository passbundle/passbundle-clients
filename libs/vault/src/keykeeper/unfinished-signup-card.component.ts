import { ChangeDetectionStrategy, Component, computed, inject, input, output } from "@angular/core";
import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import {
  unfinishedSignup,
  withSignupFinished,
} from "@bitwarden/common/vault/keykeeper/unfinished-signup";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

/**
 * Keykeeper: a login saved the moment a generated password went into a
 * sign-up form, whose sign-up isn't known to have finished (DESIGN.md,
 * "Saving", "Generated passwords are saved at once"), above the item in the
 * extension and the web vault: "Sign-up not finished: did this account get
 * made?", with Keep (the note comes off) and Delete (the login goes to the
 * trash, where it can still be restored). Both are normal saves. Only for
 * people who can edit the item.
 */
@Component({
  selector: "vault-keykeeper-unfinished-signup-card",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsyncActionsModule, ButtonModule, CalloutModule, I18nPipe, TypographyModule],
  template: `
    @if (shown(); as s) {
      <bit-callout
        [type]="s.refused ? 'danger' : 'warning'"
        [title]="'keykeeperSignupUnfinishedTitle' | i18n"
        data-testid="keykeeper-unfinished-signup-card"
      >
        <p class="tw-mb-0">{{ s.text }}</p>
        <div class="tw-mt-3 tw-flex tw-flex-wrap tw-gap-2">
          <button
            type="button"
            bitButton
            buttonType="primary"
            size="small"
            [bitAction]="keep"
            data-testid="keykeeper-unfinished-signup-keep"
          >
            {{ "keykeeperSignupKeep" | i18n }}
          </button>
          <button
            type="button"
            bitButton
            buttonType="secondary"
            size="small"
            [bitAction]="remove"
            data-testid="keykeeper-unfinished-signup-delete"
          >
            {{ "keykeeperSignupDelete" | i18n }}
          </button>
        </div>
      </bit-callout>
    }
  `,
})
export class KeykeeperUnfinishedSignupCardComponent {
  private readonly accountService = inject(AccountService);
  private readonly cipherService = inject(CipherService);
  private readonly i18nService = inject(I18nService);
  private readonly logService = inject(LogService);
  private readonly toastService = inject(ToastService);

  readonly cipher = input<CipherView | null | undefined>();
  /** The item as saved, after Keep. */
  readonly saved = output<CipherView>();
  /** The item went to the trash, after Delete. */
  readonly deleted = output<void>();

  protected readonly shown = computed(() => {
    const cipher = this.cipher();
    const note = unfinishedSignup(cipher);
    if (cipher == null || note == null || cipher.edit !== true || cipher.isDeleted) {
      return null;
    }
    const when = new Date(note.at).toLocaleString(this.i18nService.translationLocale, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const refused = note.state === "refused";
    return {
      refused,
      text: this.i18nService.t(
        refused ? "keykeeperSignupRefusedText" : "keykeeperSignupUnfinishedText",
        note.site,
        when,
      ),
    };
  });

  protected readonly keep = async () => {
    const cipher = this.cipher();
    if (cipher == null || unfinishedSignup(cipher) == null) {
      return;
    }
    try {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const saved = await this.cipherService.updateWithServer(
        withSignupFinished(cipher),
        userId,
        cipher,
      );
      this.toastService.showToast({
        variant: "success",
        message: this.i18nService.t("keykeeperSignupKept"),
      });
      this.saved.emit(saved);
    } catch (e) {
      this.failed(e);
    }
  };

  protected readonly remove = async () => {
    const cipher = this.cipher();
    if (cipher == null || unfinishedSignup(cipher) == null) {
      return;
    }
    try {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      await this.cipherService.softDeleteWithServer(cipher.id, userId);
      this.toastService.showToast({
        variant: "success",
        message: this.i18nService.t("keykeeperSignupDeleted"),
      });
      this.deleted.emit();
    } catch (e) {
      this.failed(e);
    }
  };

  private failed(e: unknown) {
    this.logService.error(e);
    this.toastService.showToast({
      variant: "error",
      message: this.i18nService.t("keykeeperSignupSaveFailed"),
    });
  }
}
