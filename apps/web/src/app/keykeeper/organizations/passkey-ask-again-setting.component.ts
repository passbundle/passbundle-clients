import { ChangeDetectionStrategy, Component, effect, input, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";

import { PasskeyAskAgainMode } from "@bitwarden/common/admin-console/keykeeper/passkey-ask-again";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";
import { KeykeeperConfirmChangeService } from "../confirm-change/confirm-change.service";
import {
  KeykeeperPasskeyAskAgainApiService,
  OrgPasskeyAskAgainView,
} from "../passkeys/passkey-ask-again-api.service";
import { passkeyAskAgainForm, readForm, showInForm } from "../passkeys/passkey-ask-again-form";

/** What each choice says once it's saved. */
export const ORG_SAVED: Record<PasskeyAskAgainMode, string> = {
  off: "Saved. An unlocked vault is enough for this organization's people to sign in with a passkey.",
  everySite:
    "Saved. This organization's people confirm it's them before signing in with a passkey on every site.",
  chosenSites:
    "Saved. This organization's people confirm it's them before signing in with a passkey on the sites you chose.",
};

/**
 * Keykeeper: an organization's "Ask again before a passkey sign-in", on its Settings page, for
 * owners and admins (and its MSP's admins); the server answers no one else, and the card stays
 * hidden. Off by default: an unlocked vault counts as verified. It covers every confirmed member,
 * owners and admins too, and a member's own setting can only ask for more. Saving asks for the
 * master password. See DESIGN.md, "Asking again before a passkey sign-in (D38)".
 */
@Component({
  selector: "app-keykeeper-passkey-ask-again-setting",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (setting(); as s) {
      <section data-testid="passkey-ask-again-setting">
        <h1 bitTypography="h1" class="tw-mt-16 tw-pb-2.5">Ask again before a passkey sign-in</h1>
        <p bitTypography="body1">
          While a vault is unlocked, signing in to a site with a passkey asks for nothing more. Have
          this organization's people confirm it's them first, with their master password, a PIN, or
          biometrics. It covers every passkey saved in their account here, their own included, not
          ones kept in a browser, on a phone, or on a security key. Each person can ask for more in
          their own settings.
        </p>
        @if (s.msp && s.requiredByMsp) {
          <p bitTypography="body2" data-testid="passkey-ask-again-setting-msp">
            <span bitBadge variant="primary" startIcon="bwi-lock" [truncate]="false"
              >Required by {{ s.msp.name }}</span
            >
            {{ s.msp.name }} sets this for every client, so only {{ s.msp.name }}'s console changes
            it.
          </p>
        } @else if (s.msp) {
          <p bitTypography="body2" data-testid="passkey-ask-again-setting-msp">
            {{ s.msp.name }} sets this by default. Changing it here makes it this organization's own
            setting.
          </p>
        }
        <form [formGroup]="form" [bitSubmit]="save" aria-label="Ask again before a passkey sign-in">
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
                data-testid="org-passkey-sites"
              ></textarea>
              <bit-hint
                >One per line, such as example.com. A site covers the sites under it too.</bit-hint
              >
            </bit-form-field>
          }
          @if (error(); as words) {
            <p bitTypography="body2" class="tw-text-danger" data-testid="org-passkey-sites-error">
              {{ words }}
            </p>
          }
          @if (!s.requiredByMsp) {
            <button bitButton bitFormButton buttonType="primary" type="submit">Save</button>
          }
        </form>
      </section>
    }
  `,
})
export class KeykeeperPasskeyAskAgainSettingComponent {
  readonly organizationId = input.required<string>();

  protected readonly setting = signal<OrgPasskeyAskAgainView | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly form = passkeyAskAgainForm();
  protected readonly mode = toSignal(this.form.controls.mode.valueChanges, {
    initialValue: this.form.controls.mode.value,
  });

  constructor(
    private readonly api: KeykeeperPasskeyAskAgainApiService,
    private readonly confirmChange: KeykeeperConfirmChangeService,
    private readonly toastService: ToastService,
  ) {
    effect(() => {
      const id = this.organizationId();
      // Not an owner or admin: the server says not found, and the card stays hidden.
      this.api.getOrg(id).then(
        (s) => this.show(s),
        () => this.setting.set(null),
      );
    });
  }

  private show(setting: OrgPasskeyAskAgainView) {
    showInForm(this.form, setting);
    this.setting.set(setting);
    // The MSP sets it for every client, so it's not this page's to change.
    if (setting.requiredByMsp) {
      this.form.disable();
    } else {
      this.form.enable();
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
      const saved = await this.confirmChange.send(
        "keykeeperConfirmOrgPasskeyAskAgain",
        (verification) =>
          this.api.setOrg(this.organizationId(), asked.mode, asked.sites, verification),
      );
      if (saved == null) {
        return;
      }
      this.show(saved);
      this.toastService.showToast({ variant: "success", message: ORG_SAVED[saved.mode] });
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    }
  };
}
