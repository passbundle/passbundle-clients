import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { firstValueFrom } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import {
  orgAskingAgainWords,
  orgsAskingAgain,
  ownPasskeyAskAgainOpened,
  ownPasskeySitesText,
  PasskeyAskAgainMode,
  PASSKEY_ASK_AGAIN_OFF,
} from "@bitwarden/common/admin-console/keykeeper/passkey-ask-again";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { UserId } from "@bitwarden/common/types/guid";
import { ToastService } from "@bitwarden/components";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString } from "@bitwarden/legacy-crypto";

import { SharedModule } from "../../shared";
import { KeykeeperConfirmChangeService } from "../confirm-change/confirm-change.service";

import { KeykeeperPasskeyAskAgainApiService } from "./passkey-ask-again-api.service";
import { passkeyAskAgainForm, readForm, showInForm } from "./passkey-ask-again-form";

/** What each choice says once it's saved. */
export const OWN_SAVED: Record<PasskeyAskAgainMode, string> = {
  off: "Saved. An unlocked vault is enough to sign in with a passkey.",
  everySite: "Saved. You'll confirm it's you before signing in with a passkey on every site.",
  chosenSites:
    "Saved. You'll confirm it's you before signing in with a passkey on the sites you chose.",
};

/**
 * Keykeeper: a person's own "Ask again before signing in with a passkey", in Settings, Security,
 * Passkeys (DESIGN.md, "Asking again before a passkey sign-in (D38)"). Their chosen sites are
 * encrypted with their account's key before they're sent, and decrypted here to show. Each
 * organization that asks for more is named under it; the stricter wins, so theirs can't be turned
 * off here. Saving asks for the master password.
 */
@Component({
  selector: "app-keykeeper-own-passkey-ask-again",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    <section data-testid="own-passkey-ask-again">
      <h2 bitTypography="h2">Ask again before signing in with a passkey</h2>
      <p bitTypography="body1">
        While your vault is unlocked, signing in to a site with a passkey asks for nothing more. You
        can have it ask you to confirm it's you first, with your master password, a PIN, or
        biometrics.
      </p>
      <form
        [formGroup]="form"
        [bitSubmit]="save"
        aria-label="Ask again before signing in with a passkey"
      >
        <bit-radio-group formControlName="mode">
          <bit-radio-button value="off">
            <bit-label>No, an unlocked vault is enough</bit-label>
          </bit-radio-button>
          <bit-radio-button value="everySite">
            <bit-label>On every site</bit-label>
          </bit-radio-button>
          <bit-radio-button value="chosenSites">
            <bit-label>On these sites</bit-label>
          </bit-radio-button>
        </bit-radio-group>
        @if (mode() === "chosenSites") {
          <bit-form-field>
            <bit-label>Sites</bit-label>
            <textarea
              bitInput
              rows="4"
              formControlName="sites"
              data-testid="passkey-sites"
            ></textarea>
            <bit-hint
              >One per line, such as example.com. A site covers the sites under it too.</bit-hint
            >
          </bit-form-field>
        }
        @if (error(); as words) {
          <p bitTypography="body2" class="tw-text-danger" data-testid="passkey-sites-error">
            {{ words }}
          </p>
        }
        @for (words of orgWords(); track words) {
          <p bitTypography="body2" data-testid="passkey-org-asks">{{ words }}</p>
        }
        <button bitButton bitFormButton buttonType="primary" type="submit">Save</button>
      </form>
    </section>
  `,
})
export class KeykeeperOwnPasskeyAskAgainComponent {
  protected readonly form = passkeyAskAgainForm();
  protected readonly mode = toSignal(this.form.controls.mode.valueChanges, {
    initialValue: this.form.controls.mode.value,
  });
  protected readonly error = signal<string | null>(null);
  protected readonly orgWords = signal<string[]>([]);

  constructor(
    private readonly api: KeykeeperPasskeyAskAgainApiService,
    private readonly accountService: AccountService,
    private readonly organizationService: OrganizationService,
    private readonly keyService: KeyService,
    private readonly encryptService: EncryptService,
    private readonly confirmChange: KeykeeperConfirmChangeService,
    private readonly toastService: ToastService,
  ) {
    void this.load();
  }

  private userId(): Promise<UserId> {
    return firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
  }

  private async load() {
    const userId = await this.userId();
    const orgs = (await firstValueFrom(this.organizationService.organizations$(userId))) ?? [];
    this.orgWords.set(
      orgsAskingAgain(
        orgs.map((o) => ({
          id: o.id,
          name: o.name,
          member: o.status === OrganizationUserStatusType.Confirmed && o.enabled,
          setting: o.keykeeperPasskeyAskAgain ?? PASSKEY_ASK_AGAIN_OFF,
        })),
      ).map(orgAskingAgainWords),
    );
    try {
      const own = await this.api.getOwn();
      let decrypted: string | null = null;
      if (own.mode === "chosenSites" && own.encryptedSites != null) {
        const key = await firstValueFrom(this.keyService.userKey$(userId));
        decrypted =
          key == null
            ? null
            : await this.encryptService.decryptString(new EncString(own.encryptedSites), key);
      }
      showInForm(this.form, ownPasskeyAskAgainOpened(own, decrypted));
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    }
  }

  protected readonly save = async () => {
    const asked = readForm(this.form);
    if ("error" in asked) {
      this.error.set(asked.error);
      return;
    }
    this.error.set(null);
    try {
      let encryptedSites: string | null = null;
      if (asked.mode === "chosenSites") {
        const key = await firstValueFrom(this.keyService.userKey$(await this.userId()));
        if (key == null) {
          throw new Error("Unlock your vault, then try again.");
        }
        encryptedSites = (
          await this.encryptService.encryptString(ownPasskeySitesText(asked.sites), key)
        ).encryptedString;
      }
      const saved = await this.confirmChange.send(
        "keykeeperConfirmOwnPasskeyAskAgain",
        (verification) => this.api.setOwn(asked.mode, encryptedSites, verification),
      );
      if (saved == null) {
        return;
      }
      showInForm(this.form, asked);
      this.toastService.showToast({ variant: "success", message: OWN_SAVED[saved.mode] });
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    }
  };
}
