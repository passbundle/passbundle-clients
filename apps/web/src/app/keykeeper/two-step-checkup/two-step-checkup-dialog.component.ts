// Keykeeper: "Check it" for the second step's check-up in the web vault
// (DESIGN.md, "Two-step login at sign-up (D47.2)", "The check-up, a week
// later"). A touch of the security key or passkey where the account has one,
// with "Use my authenticator app instead" where it has that too; otherwise the
// authenticator app's 6-digit code (or a YubiKey's). The server checks it as a
// sign-in would and says "It works." or "That didn't work. Set it up again or
// use another way.", with a way to Settings, Two-step login. A refusal (too
// many tries) shows in the server's words.

import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { KeykeeperTwoStepCheckup, TwoStepCheckupProvider } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import {
  ButtonModule,
  CalloutModule,
  DIALOG_DATA,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  InputModule,
  LinkModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import {
  extractWebAuthnRequestOptions,
  serializeWebAuthnAssertion,
  serverRefusalMessage,
  toPublicKeyRequestOptions,
} from "../webauthn-assertion";

export type KeykeeperTwoStepCheckupDialogData = {
  providers: TwoStepCheckupProvider[];
};

/** "works" once a check worked; "failed" when the last one didn't. */
export type KeykeeperTwoStepCheckupResult = "works" | "failed";

type CheckupMethod = "key" | "authenticator" | "yubikey";

const TWO_STEP_SETTINGS = "/settings/security/two-factor";

function canUseWebAuthn(): boolean {
  return (
    typeof globalThis.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    navigator.credentials != null
  );
}

/** The method Check it starts with: the key where the account and this browser have one. */
export function firstCheckupMethod(
  providers: readonly TwoStepCheckupProvider[],
  webAuthn: boolean,
): CheckupMethod {
  if (providers.includes(TwoStepCheckupProvider.WebAuthn) && webAuthn) {
    return "key";
  }
  if (providers.includes(TwoStepCheckupProvider.Authenticator)) {
    return "authenticator";
  }
  if (providers.includes(TwoStepCheckupProvider.YubiKey)) {
    return "yubikey";
  }
  return "key";
}

@Component({
  selector: "app-keykeeper-two-step-checkup-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
    DialogModule,
    FormFieldModule,
    I18nPipe,
    InputModule,
    LinkModule,
    ReactiveFormsModule,
    TypographyModule,
  ],
  template: `
    <bit-dialog
      dialogSize="small"
      [title]="'keykeeperTwoStepCheckupTitle' | i18n"
      data-testid="two-step-checkup-dialog"
    >
      <ng-container bitDialogContent>
        @if (result() === "works") {
          <p bitTypography="body1" class="tw-mb-0" data-testid="two-step-checkup-works">
            {{ "keykeeperTwoStepCheckupWorks" | i18n }}
          </p>
        } @else {
          @if (result() === "failed") {
            <div class="tw-mb-4" data-testid="two-step-checkup-failed">
              <bit-callout type="danger" [title]="null">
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
              </bit-callout>
            </div>
          }
          @if (error(); as message) {
            <div class="tw-mb-4" data-testid="two-step-checkup-error">
              <bit-callout type="danger" [title]="null">{{ message }}</bit-callout>
            </div>
          }

          @if (method() === "key") {
            <p bitTypography="body1" data-testid="two-step-checkup-key-prompt">
              {{ "keykeeperTwoStepCheckupKeyPrompt" | i18n }}
            </p>
            @if (hasAuthenticator) {
              <button
                type="button"
                bitLink
                linkType="primary"
                data-testid="two-step-checkup-use-authenticator"
                [disabled]="busy()"
                (click)="useAuthenticator()"
              >
                {{ "keykeeperTwoStepCheckupUseAuthenticator" | i18n }}
              </button>
            }
          } @else {
            <p bitTypography="body1" data-testid="two-step-checkup-code-prompt">
              {{
                (method() === "yubikey"
                  ? "keykeeperTwoStepCheckupYubiKeyPrompt"
                  : "keykeeperTwoStepCheckupCodePrompt"
                ) | i18n
              }}
            </p>
            <form [formGroup]="form" (ngSubmit)="checkCode()">
              <bit-form-field disableMargin>
                <bit-label>{{ "keykeeperTwoStepCheckupCodeLabel" | i18n }}</bit-label>
                <input
                  bitInput
                  type="text"
                  formControlName="code"
                  autocomplete="one-time-code"
                  [attr.inputmode]="method() === 'authenticator' ? 'numeric' : null"
                  [spellcheck]="false"
                  data-testid="two-step-checkup-code"
                />
              </bit-form-field>
            </form>
          }
        }
      </ng-container>
      <ng-container bitDialogFooter>
        @if (result() === "works") {
          <button
            type="button"
            bitButton
            buttonType="primary"
            data-testid="two-step-checkup-close"
            (click)="close()"
          >
            {{ "close" | i18n }}
          </button>
        } @else {
          @if (method() === "key") {
            <button
              type="button"
              bitButton
              buttonType="primary"
              data-testid="two-step-checkup-use-key"
              [loading]="busy()"
              [disabled]="busy()"
              (click)="checkKey()"
            >
              {{ "keykeeperTwoStepCheckupUseKey" | i18n }}
            </button>
          } @else {
            <button
              type="button"
              bitButton
              buttonType="primary"
              data-testid="two-step-checkup-check"
              [loading]="busy()"
              [disabled]="busy()"
              (click)="checkCode()"
            >
              {{ "keykeeperTwoStepCheckupCheck" | i18n }}
            </button>
          }
          <button type="button" bitButton buttonType="secondary" (click)="close()">
            {{ "cancel" | i18n }}
          </button>
        }
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperTwoStepCheckupDialogComponent {
  private readonly data = inject<KeykeeperTwoStepCheckupDialogData>(DIALOG_DATA);
  private readonly dialogRef =
    inject<DialogRef<KeykeeperTwoStepCheckupResult | undefined>>(DialogRef);
  private readonly i18nService = inject(I18nService);
  private readonly router = inject(Router);
  private readonly checkup = new KeykeeperTwoStepCheckup(inject(ApiService));

  protected readonly hasAuthenticator = this.data.providers.includes(
    TwoStepCheckupProvider.Authenticator,
  );
  protected readonly method = signal<CheckupMethod>(
    firstCheckupMethod(this.data.providers, canUseWebAuthn()),
  );
  protected readonly result = signal<KeykeeperTwoStepCheckupResult | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly codeProvider = computed(() =>
    this.method() === "yubikey"
      ? TwoStepCheckupProvider.YubiKey
      : TwoStepCheckupProvider.Authenticator,
  );

  protected readonly form = new FormGroup({
    code: new FormControl("", { nonNullable: true }),
  });

  static async open(
    dialogService: DialogService,
    data: KeykeeperTwoStepCheckupDialogData,
  ): Promise<KeykeeperTwoStepCheckupResult | null> {
    const ref = dialogService.open<
      KeykeeperTwoStepCheckupResult | undefined,
      KeykeeperTwoStepCheckupDialogData
    >(KeykeeperTwoStepCheckupDialogComponent, { data });
    return (await firstValueFrom(ref.closed)) ?? null;
  }

  protected useAuthenticator(): void {
    this.error.set(null);
    this.result.set(null);
    this.method.set("authenticator");
  }

  protected async checkCode(): Promise<void> {
    const code = this.form.controls.code.value.replace(/\s+/g, "");
    if (this.busy() || code === "") {
      return;
    }
    await this.run(() => this.checkup.check(this.codeProvider(), code));
  }

  protected async checkKey(): Promise<void> {
    if (this.busy()) {
      return;
    }
    await this.run(async () => {
      // The check-up's own challenge, from a first ask without the key's answer.
      const refusal = await this.checkup.keyChallenge();
      const options = extractWebAuthnRequestOptions(refusal);
      if (options == null) {
        throw refusal;
      }
      const credential = (await navigator.credentials.get({
        publicKey: toPublicKeyRequestOptions(options),
      })) as PublicKeyCredential | null;
      if (credential == null) {
        throw new Error(this.i18nService.t("keykeeperSecondStepNoKeyReturned"));
      }
      return this.checkup.check(
        TwoStepCheckupProvider.WebAuthn,
        serializeWebAuthnAssertion(credential),
      );
    });
  }

  protected async openSettings(): Promise<void> {
    this.close();
    await this.router.navigate([TWO_STEP_SETTINGS]);
  }

  protected close(): void {
    void this.dialogRef.close(this.result() ?? undefined);
  }

  private async run(check: () => Promise<boolean>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const works = await check();
      this.result.set(works ? "works" : "failed");
      this.form.reset({ code: "" });
    } catch (e) {
      // The server's refusal in its words; the browser's and ours in plain ones.
      this.error.set(
        (e instanceof ErrorResponse ? serverRefusalMessage(e) : null) ?? plainErrorMessage(e),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
