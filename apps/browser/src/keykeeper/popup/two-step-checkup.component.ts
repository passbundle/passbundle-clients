// Keykeeper: the second step's check-up in the popup's vault (DESIGN.md,
// "Two-step login at sign-up (D47.2)", "The check-up, a week later"): one
// line, "Check your second step still works", with Check it and Not now, in
// the two-step nudge's place while it's due (KeykeeperTwoStepNudgeComponent
// decides which shows). The popup can't ask for a security key the way a page
// can, so Check it asks here for the authenticator app's 6-digit code (or a
// YubiKey's), and for an account whose only second step is a security key or
// passkey, opens the web vault, which asks for its touch. The server says
// "It works." or "That didn't work. Set it up again or use another way.",
// with a way to the web vault's Settings, Two-step login. Not now hides the
// line on this device until the next day.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperTwoStepCheckup,
  TwoStepCheckupDue,
  TwoStepCheckupProvider,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import {
  ButtonModule,
  CalloutModule,
  FormFieldModule,
  InputModule,
  LinkModule,
} from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";
import { I18nPipe } from "@bitwarden/ui-common";

import { BrowserApi } from "../../platform/browser/browser-api";

type CheckupStep = "line" | "code" | "works";

/** The code the popup asks for: the authenticator app's, else a YubiKey's; null for a key alone. */
export function popupCheckupProvider(
  providers: readonly TwoStepCheckupProvider[],
): TwoStepCheckupProvider | null {
  if (providers.includes(TwoStepCheckupProvider.Authenticator)) {
    return TwoStepCheckupProvider.Authenticator;
  }
  if (providers.includes(TwoStepCheckupProvider.YubiKey)) {
    return TwoStepCheckupProvider.YubiKey;
  }
  return null;
}

@Component({
  selector: "app-keykeeper-two-step-checkup",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
    FormFieldModule,
    I18nPipe,
    InputModule,
    LinkModule,
    ReactiveFormsModule,
  ],
  template: `
    <bit-callout type="info" [title]="null" class="tw-mb-3 tw-block" data-testid="two-step-checkup">
      <p class="tw-mb-2">{{ "keykeeperTwoStepCheckupLine" | i18n }}</p>
      @switch (step()) {
        @case ("line") {
          <div class="tw-flex tw-flex-wrap tw-gap-2">
            <button
              bitButton
              buttonType="primary"
              type="button"
              data-testid="two-step-checkup-check-it"
              (click)="checkIt()"
            >
              {{ "keykeeperTwoStepCheckupCheckIt" | i18n }}
            </button>
            <button
              bitButton
              buttonType="secondary"
              type="button"
              data-testid="two-step-checkup-not-now"
              (click)="notNow()"
            >
              {{ "keykeeperTwoStepCheckupNotNow" | i18n }}
            </button>
          </div>
        }
        @case ("code") {
          @if (failed()) {
            <p class="tw-mb-2 tw-text-danger" data-testid="two-step-checkup-failed">
              {{ "keykeeperTwoStepCheckupFailed" | i18n }}
              <button
                type="button"
                bitLink
                linkType="primary"
                data-testid="two-step-checkup-settings"
                (click)="openSettings()"
              >
                {{ "keykeeperTwoStepCheckupSettingsLink" | i18n }}
              </button>
            </p>
          }
          @if (error(); as message) {
            <p class="tw-mb-2 tw-text-danger" data-testid="two-step-checkup-error">
              {{ message }}
            </p>
          }
          <form [formGroup]="form" (ngSubmit)="checkCode()">
            <bit-form-field>
              <bit-label>{{ codePromptKey() | i18n }}</bit-label>
              <input
                bitInput
                type="text"
                formControlName="code"
                autocomplete="one-time-code"
                [attr.inputmode]="provider() === Provider.Authenticator ? 'numeric' : null"
                [spellcheck]="false"
                data-testid="two-step-checkup-code"
              />
            </bit-form-field>
            <div class="tw-flex tw-flex-wrap tw-gap-2">
              <button
                bitButton
                buttonType="primary"
                type="submit"
                data-testid="two-step-checkup-check"
                [loading]="busy()"
                [disabled]="busy()"
              >
                {{ "keykeeperTwoStepCheckupCheck" | i18n }}
              </button>
              <button bitButton buttonType="secondary" type="button" (click)="step.set('line')">
                {{ "cancel" | i18n }}
              </button>
            </div>
          </form>
        }
        @case ("works") {
          <p class="tw-mb-2" data-testid="two-step-checkup-works">
            {{ "keykeeperTwoStepCheckupWorks" | i18n }}
          </p>
          <button
            bitButton
            buttonType="secondary"
            type="button"
            data-testid="two-step-checkup-close"
            (click)="done.emit()"
          >
            {{ "close" | i18n }}
          </button>
        }
      }
    </bit-callout>
  `,
})
export class KeykeeperTwoStepCheckupComponent {
  /** The check-up that's due, with the methods it can check. */
  readonly due = input.required<TwoStepCheckupDue>();
  /** The line is done here: it worked, or Not now. */
  readonly done = output<void>();

  private readonly environmentService = inject(EnvironmentService);
  private readonly checkup = new KeykeeperTwoStepCheckup(inject(ApiService), {
    stateProvider: inject(StateProvider, { optional: true }),
    accountService: inject(AccountService, { optional: true }),
  });

  protected readonly Provider = TwoStepCheckupProvider;
  protected readonly step = signal<CheckupStep>("line");
  protected readonly failed = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly provider = computed(() => popupCheckupProvider(this.due().providers));
  protected readonly codePromptKey = computed(() =>
    this.provider() === TwoStepCheckupProvider.YubiKey
      ? "keykeeperTwoStepCheckupYubiKeyPrompt"
      : "keykeeperTwoStepCheckupCodePrompt",
  );

  protected readonly form = new FormGroup({
    code: new FormControl("", { nonNullable: true }),
  });

  protected async checkIt(): Promise<void> {
    if (this.provider() == null) {
      // Only a security key or passkey: the web vault asks for its touch.
      await this.openWebVault("/#/vault");
      return;
    }
    this.failed.set(false);
    this.error.set(null);
    this.step.set("code");
  }

  protected async notNow(): Promise<void> {
    this.done.emit();
    await this.checkup.notNow();
  }

  protected async checkCode(): Promise<void> {
    const provider = this.provider();
    const code = this.form.controls.code.value.replace(/\s+/g, "");
    if (this.busy() || provider == null || code === "") {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const works = await this.checkup.check(provider, code);
      this.failed.set(!works);
      this.form.reset({ code: "" });
      if (works) {
        this.step.set("works");
      }
    } catch (e) {
      // The server's refusal in its words, anything else in plain ones.
      this.error.set(
        (e instanceof ErrorResponse && typeof e.message === "string" && e.message.trim() !== ""
          ? e.message
          : null) ?? plainErrorMessage(e),
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async openSettings(): Promise<void> {
    await this.openWebVault("/#/settings/security/two-factor");
  }

  private async openWebVault(path: string): Promise<void> {
    const environment = await firstValueFrom(this.environmentService.environment$);
    const webVaultUrl = environment.getWebVaultUrl().replace(/\/+$/, "");
    await BrowserApi.createNewTab(`${webVaultUrl}${path}`);
  }
}
