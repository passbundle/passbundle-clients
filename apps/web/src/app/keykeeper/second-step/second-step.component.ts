// Keykeeper: "Add a second step" at personal sign-up, after the account is made
// and signed in, or when opened from the extension's sign-up (DESIGN.md,
// "Two-step login at sign-up (D47.2)").
// Accounts a business requires two-step login of never see this personal sign-up step: they have no Skip and set it up through /two-step-setup instead.

import {
  ChangeDetectionStrategy,
  Component,
  inject,
  NgZone,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { rememberSecondStepSkip } from "@bitwarden/admin-console/common";
import { KeykeeperSecondStepSkipDialogComponent } from "@bitwarden/angular/auth/keykeeper/second-step-skip/second-step-skip-dialog.component";
import { UserVerificationDialogComponent } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import {
  fetchKeykeeperSecondStepConfig,
  KeykeeperSecondStepServerConfig,
  secondStepSkipConfirmText,
} from "@bitwarden/common/auth/keykeeper/second-step-config";
import { WebAuthnChallengeResponse } from "@bitwarden/common/auth/models/response/web-authn-challenge.response";
import { ServerSideVerification } from "@bitwarden/common/auth/types/verification";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { Fido2Utils } from "@bitwarden/common/platform/services/fido2/fido2-utils";
import { UserId } from "@bitwarden/common/types/guid";
import {
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  DialogService,
  FormFieldModule,
  IconModule,
  InputModule,
  LinkModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";
import { I18nPipe } from "@bitwarden/ui-common";

import { KeykeeperSecondStepHandoffService } from "./second-step-handoff.service";

const SecondStepScreen = Object.freeze({
  Loading: "loading",
  Verify: "verify",
  WebAuthn: "webauthn",
  Authenticator: "authenticator",
  Done: "done",
} as const);
type SecondStepScreen = (typeof SecondStepScreen)[keyof typeof SecondStepScreen];

type AddedMethod = "webauthn" | "authenticator";

/** Upstream's QR code library, which the web vault serves (scripts/qrious.min.js). */
type QRiousConstructor = new (options: {
  element: HTMLElement | null;
  value: string;
  size: number;
}) => unknown;
const qrious = () => (window as unknown as { QRious?: QRiousConstructor }).QRious;

function isPublicKeyCredentialAvailable(): boolean {
  return typeof globalThis.PublicKeyCredential !== "undefined";
}

/** Reads the refusal sentence from a server error body as Section 0 specifies. */
function serverRefusalMessage(e: unknown): string | null {
  const raw =
    e instanceof ErrorResponse
      ? ((e as unknown as { response?: Record<string, unknown> }).response ?? null)
      : typeof e === "object" && e != null
        ? (e as Record<string, unknown>)
        : null;
  if (raw != null) {
    const errorModel = (raw.ErrorModel ?? raw.errorModel) as Record<string, unknown> | undefined;
    for (const candidate of [
      raw.message,
      raw.Message,
      raw.error_description,
      errorModel?.Message,
      errorModel?.message,
    ]) {
      if (typeof candidate === "string" && candidate.trim() !== "") {
        return candidate;
      }
    }
  }
  if (e instanceof ErrorResponse) {
    const single = e.getSingleMessage();
    if (typeof single === "string" && single.trim() !== "") {
      return single;
    }
  }
  return null;
}

/** Extracts WebAuthn request options from a 400 "Two factor required" error body, if present. */
function extractWebAuthnRequestOptions(e: unknown): Record<string, unknown> | null {
  const raw =
    e instanceof ErrorResponse
      ? ((e as unknown as { response?: Record<string, unknown> }).response ?? null)
      : typeof e === "object" && e != null
        ? (e as Record<string, unknown>)
        : null;
  if (raw == null) {
    return null;
  }
  const providers2 = (raw.TwoFactorProviders2 ?? raw.twoFactorProviders2) as
    Record<string, unknown> | undefined;
  if (providers2 == null || typeof providers2 !== "object") {
    return null;
  }
  const provider7 = providers2["7"];
  if (typeof provider7 === "string") {
    try {
      const parsed = JSON.parse(provider7) as unknown;
      return typeof parsed === "object" && parsed != null
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof provider7 === "object" && provider7 != null
    ? (provider7 as Record<string, unknown>)
    : null;
}

/** Turns server WebAuthn assertion options (base64url fields) into `PublicKeyCredentialRequestOptions`. */
function toPublicKeyRequestOptions(
  raw: Record<string, unknown>,
): PublicKeyCredentialRequestOptions {
  const source =
    typeof raw.publicKey === "object" && raw.publicKey != null
      ? (raw.publicKey as Record<string, unknown>)
      : raw;
  const copy: Record<string, unknown> = { ...source };
  if (typeof source.challenge === "string") {
    copy.challenge = Fido2Utils.stringToArray(source.challenge);
  }
  if (Array.isArray(source.allowCredentials)) {
    copy.allowCredentials = source.allowCredentials.map((entry: unknown) => {
      if (typeof entry === "object" && entry != null) {
        const item = entry as Record<string, unknown>;
        return {
          ...item,
          id: typeof item.id === "string" ? Fido2Utils.stringToArray(item.id) : item.id,
        };
      }
      return entry;
    });
  }
  return copy as unknown as PublicKeyCredentialRequestOptions;
}

/** Serializes a WebAuthn assertion the same way upstream's WebAuthn sign-in does. */
function serializeWebAuthnAssertion(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAssertionResponse;
  return JSON.stringify({
    id: credential.id,
    rawId: Fido2Utils.arrayToString(Fido2Utils.bufferSourceToUint8Array(credential.rawId)),
    type: credential.type,
    extensions: credential.getClientExtensionResults(),
    response: {
      authenticatorData: Fido2Utils.arrayToString(
        Fido2Utils.bufferSourceToUint8Array(response.authenticatorData),
      ),
      clientDataJson: Fido2Utils.arrayToString(
        Fido2Utils.bufferSourceToUint8Array(response.clientDataJSON),
      ),
      signature: Fido2Utils.arrayToString(Fido2Utils.bufferSourceToUint8Array(response.signature)),
    },
  });
}

@Component({
  selector: "app-keykeeper-second-step",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
    CheckboxModule,
    FormFieldModule,
    I18nPipe,
    IconModule,
    InputModule,
    LinkModule,
    ReactiveFormsModule,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-second-step">
      @if (step() !== Screen.Done) {
        <h1 bitTypography="h3" class="tw-mb-2" data-testid="second-step-title">
          {{ "keykeeperSecondStepTitle" | i18n }}
        </h1>
        <p bitTypography="body1" class="tw-mb-5" data-testid="second-step-subtitle">
          {{ "keykeeperSecondStepSubtitle" | i18n }}
        </p>
      }

      @if (error(); as err) {
        <div class="tw-mb-4" data-testid="second-step-error">
          <bit-callout type="danger" [title]="null">{{ err }}</bit-callout>
        </div>
      }

      @switch (step()) {
        @case (Screen.Loading) {
          <div
            class="tw-flex tw-items-center tw-justify-center tw-py-6"
            data-testid="second-step-loading"
          >
            <bit-icon
              name="bwi-spinner"
              class="bwi-spin bwi-2x"
              [ariaLabel]="'loading' | i18n"
            ></bit-icon>
          </div>
          <div class="tw-mt-4 tw-text-center">
            <button
              id="keykeeper-second-step_button_loading-skip"
              data-testid="second-step-skip"
              type="button"
              bitLink
              linkType="primary"
              (click)="skip()"
            >
              {{ "keykeeperSecondStepSkip" | i18n }}
            </button>
          </div>
        }

        @case (Screen.Verify) {
          <div data-testid="second-step-verify">
            <p bitTypography="body1" class="tw-mb-4">
              {{ "keykeeperSecondStepConfirmMasterPassword" | i18n }}
            </p>
            <button
              id="keykeeper-second-step_button_verify"
              data-testid="second-step-verify-button"
              type="button"
              bitButton
              buttonType="primary"
              [block]="true"
              [loading]="busy()"
              (click)="verifyAndContinue()"
            >
              {{ "keykeeperSecondStepEnterMasterPassword" | i18n }}
            </button>
            <div class="tw-mt-4 tw-text-center">
              <button
                id="keykeeper-second-step_button_verify-skip"
                data-testid="second-step-skip"
                type="button"
                bitLink
                linkType="primary"
                [disabled]="busy()"
                (click)="skip()"
              >
                {{ "keykeeperSecondStepSkip" | i18n }}
              </button>
            </div>
          </div>
        }

        @case (Screen.WebAuthn) {
          <form
            [formGroup]="webAuthnForm"
            (ngSubmit)="turnOnWebAuthn()"
            data-testid="second-step-webauthn"
          >
            <p bitTypography="body1" class="tw-mb-4">
              {{ "keykeeperSecondStepPasskeyIntro" | i18n }}
            </p>
            <bit-form-field>
              <bit-label>{{ "keykeeperSecondStepPasskeyNameLabel" | i18n }}</bit-label>
              <input
                id="keykeeper-second-step_input_passkey-name"
                data-testid="second-step-webauthn-name"
                bitInput
                type="text"
                formControlName="name"
              />
            </bit-form-field>
            <button
              id="keykeeper-second-step_button_use-passkey"
              data-testid="second-step-webauthn-submit"
              bitButton
              buttonType="primary"
              type="submit"
              [block]="true"
              [disabled]="busy()"
              [loading]="busy()"
            >
              {{ "keykeeperSecondStepUsePasskeyButton" | i18n }}
            </button>
            <div class="tw-mt-4 tw-flex tw-flex-col tw-items-center tw-gap-2">
              <button
                id="keykeeper-second-step_button_use-authenticator"
                data-testid="second-step-use-authenticator"
                type="button"
                bitLink
                linkType="primary"
                [disabled]="busy()"
                (click)="useAuthenticatorInstead()"
              >
                {{ "keykeeperSecondStepUseAuthenticatorInstead" | i18n }}
              </button>
              <button
                id="keykeeper-second-step_button_webauthn-skip"
                data-testid="second-step-skip"
                type="button"
                bitLink
                linkType="primary"
                [disabled]="busy()"
                (click)="skip()"
              >
                {{ "keykeeperSecondStepSkip" | i18n }}
              </button>
            </div>
          </form>
        }

        @case (Screen.Authenticator) {
          <form
            [formGroup]="authenticatorForm"
            (ngSubmit)="turnOnAuthenticator()"
            data-testid="second-step-authenticator"
          >
            <p bitTypography="body1" class="tw-mb-4">
              {{ "keykeeperSecondStepAuthenticatorIntro" | i18n }}
            </p>
            <div class="tw-mb-4 tw-flex tw-justify-center">
              <canvas id="keykeeper-second-step-qr"></canvas>
            </div>
            <p bitTypography="body2" class="tw-mb-3">
              {{ "keykeeperSecondStepAuthenticatorKeyLabel" | i18n }}
              <code class="tw-break-all" data-testid="second-step-authenticator-key">{{
                key()
              }}</code>
            </p>
            <p
              bitTypography="body2"
              class="tw-mb-4 tw-text-fg-body-subtle"
              data-testid="second-step-authenticator-m4"
            >
              {{ "keykeeperSecondStepAuthenticatorM4" | i18n }}
            </p>
            <bit-form-field>
              <bit-label>{{ "keykeeperSecondStepCodeLabel" | i18n }}</bit-label>
              <input
                id="keykeeper-second-step_input_authenticator-code"
                data-testid="second-step-authenticator-code"
                bitInput
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                formControlName="code"
              />
            </bit-form-field>
            <button
              id="keykeeper-second-step_button_turn-on-authenticator"
              data-testid="second-step-authenticator-submit"
              bitButton
              buttonType="primary"
              type="submit"
              [block]="true"
              [disabled]="busy()"
              [loading]="busy()"
            >
              {{ "keykeeperSecondStepTurnOn" | i18n }}
            </button>
            <div class="tw-mt-4 tw-flex tw-flex-col tw-items-center tw-gap-2">
              @if (canUseWebAuthn()) {
                <button
                  id="keykeeper-second-step_button_use-passkey-instead"
                  data-testid="second-step-use-passkey"
                  type="button"
                  bitLink
                  linkType="primary"
                  [disabled]="busy()"
                  (click)="usePasskeyInstead()"
                >
                  {{ "keykeeperSecondStepUsePasskeyInstead" | i18n }}
                </button>
              }
              <button
                id="keykeeper-second-step_button_authenticator-skip"
                data-testid="second-step-skip"
                type="button"
                bitLink
                linkType="primary"
                [disabled]="busy()"
                (click)="skip()"
              >
                {{ "keykeeperSecondStepSkip" | i18n }}
              </button>
            </div>
          </form>
        }

        @case (Screen.Done) {
          <div data-testid="second-step-done">
            <h1 bitTypography="h3" class="tw-mb-3">
              {{ "keykeeperSecondStepOnTitle" | i18n }}
            </h1>

            @if (recoveryCode(); as rc) {
              <p bitTypography="body1" class="tw-mb-3">
                {{ "keykeeperSecondStepRecoveryIntro" | i18n }}
              </p>
              <p
                class="tw-mb-3 tw-text-center tw-font-mono tw-text-lg"
                data-testid="second-step-recovery-code"
              >
                {{ rc }}
              </p>
              <div class="tw-mb-4">
                <button
                  id="keykeeper-second-step_button_copy-recovery"
                  data-testid="second-step-copy-recovery"
                  bitButton
                  buttonType="secondary"
                  type="button"
                  (click)="copyRecoveryCode()"
                >
                  {{ "keykeeperSecondStepCopyRecoveryCode" | i18n }}
                </button>
              </div>
            }

            @if (strict() && addedMethod() === "webauthn") {
              <div
                class="tw-mb-5 tw-rounded-lg tw-border tw-border-solid tw-border-border-base tw-p-4"
                data-testid="second-step-passkey-only-section"
              >
                <bit-form-control disableMargin>
                  <input
                    id="keykeeper-second-step_checkbox_passkey-only"
                    data-testid="second-step-passkey-only"
                    type="checkbox"
                    bitCheckbox
                    [formControl]="passkeyOnlyControl"
                    (change)="onPasskeyOnlyChange()"
                  />
                  <bit-label>{{ "keykeeperSecondStepPasskeyOnlyLabel" | i18n }}</bit-label>
                </bit-form-control>
                <p
                  bitTypography="body2"
                  class="tw-mb-0 tw-mt-2 tw-text-fg-body-subtle"
                  data-testid="second-step-passkey-only-hint"
                >
                  {{ "keykeeperSecondStepPasskeyOnlyHint" | i18n }}
                </p>
                @if (!secondPasskeyAdded()) {
                  <div class="tw-mt-3">
                    <button
                      id="keykeeper-second-step_button_add-second-passkey"
                      data-testid="second-step-add-second-passkey"
                      bitButton
                      buttonType="secondary"
                      type="button"
                      [disabled]="busy()"
                      (click)="addSecondPasskey()"
                    >
                      {{ "keykeeperSecondStepAddAnotherPasskey" | i18n }}
                    </button>
                  </div>
                }
              </div>
            }

            <button
              id="keykeeper-second-step_button_finish"
              data-testid="second-step-saved"
              bitButton
              buttonType="primary"
              type="button"
              [block]="true"
              [disabled]="busy()"
              (click)="finishToVault()"
            >
              {{
                (recoveryCode() ? "keykeeperSecondStepSaved" : "keykeeperSecondStepContinue") | i18n
              }}
            </button>
          </div>
        }
      }
    </div>
  `,
})
export class KeykeeperSecondStepComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly apiService = inject(ApiService);
  private readonly accountService = inject(AccountService);
  private readonly environmentService = inject(EnvironmentService);
  private readonly userVerificationService = inject(UserVerificationService, { optional: true });
  private readonly dialogService = inject(DialogService);
  private readonly platformUtilsService = inject(PlatformUtilsService);
  private readonly toastService = inject(ToastService);
  private readonly i18nService = inject(I18nService);
  private readonly ngZone = inject(NgZone);
  private readonly stateProvider = inject(StateProvider, { optional: true });
  private readonly handoff = inject(KeykeeperSecondStepHandoffService);

  protected readonly Screen = SecondStepScreen;
  protected readonly step = signal<SecondStepScreen>(SecondStepScreen.Loading);
  protected readonly canUseWebAuthn = signal<boolean>(false);
  protected readonly strict = signal<boolean>(false);
  protected readonly addedMethod = signal<AddedMethod | null>(null);
  protected readonly key = signal<string>("");
  protected readonly recoveryCode = signal<string | null>(null);
  protected readonly passkeyOnlyOn = signal<boolean>(false);
  protected readonly secondPasskeyAdded = signal<boolean>(false);
  protected readonly busy = signal<boolean>(false);
  protected readonly error = signal<string | null>(null);

  protected readonly webAuthnForm = new FormGroup({
    name: new FormControl("Security key", { nonNullable: true }),
  });
  protected readonly authenticatorForm = new FormGroup({
    code: new FormControl("", { nonNullable: true, validators: [Validators.required] }),
  });
  protected readonly passkeyOnlyControl = new FormControl<boolean>(false, { nonNullable: true });

  private readonly held: {
    userId: UserId | null;
    email: string;
    masterPasswordHash: string | null;
    authenticatorToken: string | null;
    qrScript: HTMLScriptElement | null;
    serverConfigPromise: Promise<KeykeeperSecondStepServerConfig> | null;
  } = {
    userId: null,
    email: "",
    masterPasswordHash: null,
    authenticatorToken: null,
    qrScript: null,
    serverConfigPromise: null,
  };

  async ngOnInit(): Promise<void> {
    this.canUseWebAuthn.set(isPublicKeyCredentialAvailable());

    const account = await firstValueFrom(this.accountService.activeAccount$);
    this.held.userId = account?.id ?? null;
    this.held.email = account?.email ?? "";

    const handed = this.handoff.get();
    if (handed != null && (handed.userId == null || handed.userId === this.held.userId)) {
      this.held.masterPasswordHash = handed.masterPasswordHash;
      this.strict.set(handed.strict === true);
    }

    try {
      const providers = (await this.apiService.send("GET", "/two-factor", null, true, true)) as {
        data?: { enabled?: boolean; Enabled?: boolean }[];
        Data?: { enabled?: boolean; Enabled?: boolean }[];
      } | null;
      const list = providers?.data ?? providers?.Data ?? [];
      if (list.some((p) => p?.enabled === true || p?.Enabled === true)) {
        this.clearHeld();
        await this.router.navigate(["/vault"]);
        return;
      }
    } catch (e) {
      this.showPlainError(e);
    }

    if (this.held.masterPasswordHash == null) {
      await this.askForMasterPassword();
    }

    if (this.canUseWebAuthn()) {
      this.step.set(SecondStepScreen.WebAuthn);
      return;
    }

    if (this.held.masterPasswordHash != null) {
      await this.openAuthenticator();
      if (this.step() === SecondStepScreen.Loading) {
        this.step.set(SecondStepScreen.Verify);
      }
    } else {
      this.step.set(SecondStepScreen.Verify);
    }
  }

  ngOnDestroy(): void {
    this.held.qrScript?.remove();
    this.clearHeld();
  }

  protected async verifyAndContinue(): Promise<void> {
    this.error.set(null);
    const hash = await this.ensureMasterPasswordHash();
    if (hash == null) {
      return;
    }
    if (this.canUseWebAuthn()) {
      this.step.set(SecondStepScreen.WebAuthn);
    } else {
      await this.openAuthenticator();
    }
  }

  protected async useAuthenticatorInstead(): Promise<void> {
    this.error.set(null);
    await this.openAuthenticator();
  }

  protected usePasskeyInstead(): void {
    this.error.set(null);
    this.step.set(SecondStepScreen.WebAuthn);
  }

  protected async turnOnWebAuthn(): Promise<void> {
    this.error.set(null);
    const masterPasswordHash = await this.ensureMasterPasswordHash();
    if (masterPasswordHash == null) {
      return;
    }

    await this.attempt(async () => {
      const answer = await this.registerPasskey(
        masterPasswordHash,
        this.webAuthnForm.controls.name.value.trim() ||
          this.i18nService.t("keykeeperSecondStepPasskeyDefaultName"),
      );
      this.addedMethod.set("webauthn");
      this.recoveryCode.set(answer.recoveryCode);
      this.step.set(SecondStepScreen.Done);
    });
  }

  protected async addSecondPasskey(): Promise<void> {
    this.error.set(null);
    const masterPasswordHash = await this.ensureMasterPasswordHash();
    if (masterPasswordHash == null) {
      return;
    }

    await this.attempt(async () => {
      await this.registerPasskey(
        masterPasswordHash,
        `${this.i18nService.t("keykeeperSecondStepPasskeyDefaultName")} 2`,
      );
      this.secondPasskeyAdded.set(true);
      this.toastService.showToast({
        variant: "success",
        title: "",
        message: this.i18nService.t("keykeeperSecondStepSecondPasskeyAdded"),
      });
    });
  }

  protected async turnOnAuthenticator(): Promise<void> {
    this.error.set(null);
    const code = this.authenticatorForm.controls.code.value.replace(/\s/g, "");
    if (!code) {
      this.authenticatorForm.controls.code.markAsTouched();
      return;
    }
    await this.attempt(async () => {
      const answer = (await this.apiService.send(
        "PUT",
        "/two-factor/authenticator",
        {
          key: this.key(),
          token: code,
          userVerificationToken: this.held.authenticatorToken,
        },
        true,
        true,
      )) as { keykeeperRecoveryCode?: string; KeykeeperRecoveryCode?: string } | null;
      this.addedMethod.set("authenticator");
      this.recoveryCode.set(answer?.keykeeperRecoveryCode ?? answer?.KeykeeperRecoveryCode ?? null);
      this.step.set(SecondStepScreen.Done);
    });
  }

  protected async onPasskeyOnlyChange(): Promise<void> {
    if (this.passkeyOnlyOn() || !this.passkeyOnlyControl.value) {
      return;
    }
    this.error.set(null);
    const masterPasswordHash = await this.ensureMasterPasswordHash();
    if (masterPasswordHash == null) {
      this.passkeyOnlyControl.setValue(false, { emitEvent: false });
      return;
    }

    this.busy.set(true);
    try {
      let webAuthnOptions: Record<string, unknown> | null = null;
      try {
        await this.apiService.send(
          "PUT",
          "/keykeeper/recovery/strict",
          { masterPasswordHash, passkeyOnly: true },
          true,
          true,
        );
      } catch (firstError) {
        webAuthnOptions = extractWebAuthnRequestOptions(firstError);
        if (webAuthnOptions == null) {
          throw firstError;
        }
      }

      if (webAuthnOptions != null) {
        const publicKey = toPublicKeyRequestOptions(webAuthnOptions);
        const asserted = (await navigator.credentials.get({
          publicKey,
        })) as PublicKeyCredential | null;
        if (asserted == null) {
          throw new Error(this.i18nService.t("keykeeperSecondStepNoKeyReturned"));
        }
        const twoFactorToken = serializeWebAuthnAssertion(asserted);
        await this.apiService.send(
          "PUT",
          "/keykeeper/recovery/strict",
          { masterPasswordHash, passkeyOnly: true, twoFactorToken },
          true,
          true,
        );
      }

      this.passkeyOnlyOn.set(true);
      this.passkeyOnlyControl.disable({ emitEvent: false });
      // Ticking "Only a passkey or security key" deletes the two-step recovery code on the server.
      this.recoveryCode.set(null);
    } catch (e) {
      this.passkeyOnlyControl.setValue(false, { emitEvent: false });
      const message = serverRefusalMessage(e) ?? plainErrorMessage(e);
      this.error.set(message);
      this.toastService.showToast({ variant: "error", title: "", message });
    } finally {
      this.busy.set(false);
    }
  }

  protected copyRecoveryCode(): void {
    const code = this.recoveryCode();
    if (code) {
      this.platformUtilsService.copyToClipboard(code);
      this.toastService.showToast({
        variant: "success",
        title: "",
        message: this.i18nService.t("keykeeperSecondStepCopied"),
      });
    }
  }

  protected async skip(): Promise<void> {
    this.error.set(null);
    const config = await this.getServerConfig();
    const body = secondStepSkipConfirmText({ ...config, strict: this.strict() }, (k) =>
      this.i18nService.t(k),
    );
    const confirmed = await KeykeeperSecondStepSkipDialogComponent.confirmSkip(
      this.dialogService,
      body,
    );
    if (!confirmed) {
      return;
    }

    const userId =
      this.held.userId ?? (await firstValueFrom(this.accountService.activeAccount$))?.id ?? null;
    if (userId != null && this.stateProvider != null) {
      try {
        await rememberSecondStepSkip(this.stateProvider, userId);
      } catch {
        // Never block moving on to the vault if storage fails.
      }
    }
    await this.finishToVault();
  }

  protected async finishToVault(): Promise<void> {
    this.clearHeld();
    await this.router.navigate(["/vault"]);
  }

  private clearHeld(): void {
    this.handoff.clear();
    this.held.masterPasswordHash = null;
    this.held.authenticatorToken = null;
  }

  private getServerConfig(): Promise<KeykeeperSecondStepServerConfig> {
    this.held.serverConfigPromise ??= fetchKeykeeperSecondStepConfig(this.apiService);
    return this.held.serverConfigPromise;
  }

  private async ensureMasterPasswordHash(): Promise<string | null> {
    if (this.held.masterPasswordHash != null) {
      return this.held.masterPasswordHash;
    }
    await this.askForMasterPassword();
    return this.held.masterPasswordHash;
  }

  private async askForMasterPassword(): Promise<void> {
    if (this.userVerificationService == null) {
      return;
    }
    let verifiedHash: string | null = null;
    const result = await UserVerificationDialogComponent.open(this.dialogService, {
      title: "twoStepLogin",
      verificationType: {
        type: "custom",
        verificationFn: async (secret) => {
          await this.userVerificationService!.verifyUser(secret);
          const request = await this.userVerificationService!.buildRequest(
            secret as ServerSideVerification,
          );
          if (!request?.masterPasswordHash) {
            return false;
          }
          verifiedHash = request.masterPasswordHash;
          return true;
        },
      },
    });
    if (result.userAction === "confirm" && result.verificationSuccess && verifiedHash != null) {
      this.held.masterPasswordHash = verifiedHash;
    }
  }

  private async openAuthenticator(): Promise<void> {
    const masterPasswordHash = await this.ensureMasterPasswordHash();
    if (masterPasswordHash == null) {
      return;
    }
    await this.attempt(async () => {
      const answer = (await this.apiService.send(
        "POST",
        "/two-factor/get-authenticator",
        { masterPasswordHash },
        true,
        true,
      )) as {
        authenticator?: { key?: string };
        Authenticator?: { Key?: string };
        userVerificationToken?: string;
        UserVerificationToken?: string;
      } | null;
      const secretKey = answer?.authenticator?.key ?? answer?.Authenticator?.Key ?? "";
      this.held.authenticatorToken =
        answer?.userVerificationToken ?? answer?.UserVerificationToken ?? null;
      this.key.set(secretKey);
      this.authenticatorForm.controls.code.setValue("");
      this.step.set(SecondStepScreen.Authenticator);
      await this.drawQrCode(secretKey);
    });
  }

  private async registerPasskey(
    masterPasswordHash: string,
    name: string,
  ): Promise<{ recoveryCode: string | null }> {
    const existing = (await this.apiService.send(
      "POST",
      "/two-factor/get-webauthn",
      { masterPasswordHash },
      true,
      true,
    )) as {
      webAuthn?: { keys?: { id: number }[] };
      WebAuthn?: { Keys?: { id?: number; Id?: number }[] };
      userVerificationToken?: string;
      UserVerificationToken?: string;
    } | null;
    const userVerificationToken =
      existing?.userVerificationToken ?? existing?.UserVerificationToken ?? "";
    const keys = existing?.webAuthn?.keys ?? existing?.WebAuthn?.Keys ?? [];
    const used = new Set(
      keys
        .map((k) => ("id" in k && typeof k.id === "number" ? k.id : (k as { Id?: number }).Id))
        .filter((n): n is number => typeof n === "number"),
    );
    const id = [1, 2, 3, 4, 5].find((n) => !used.has(n));
    if (id == null) {
      throw new Error(this.i18nService.t("keykeeperSecondStepFiveKeys"));
    }

    const offered = (await this.apiService.send(
      "POST",
      "/two-factor/get-webauthn-challenge",
      { userVerificationToken },
      true,
      true,
    )) as { options?: unknown; Options?: unknown } | null;
    const challenge = new WebAuthnChallengeResponse(offered?.options ?? offered?.Options);
    const credential = (await navigator.credentials
      .create({ publicKey: challenge })
      .catch((e: unknown) => {
        if (typeof DOMException !== "undefined" && e instanceof DOMException) {
          if (e.name === "InvalidStateError") {
            throw new Error(this.i18nService.t("keykeeperSecondStepAlreadySetUpKey"));
          }
        }
        throw e;
      })) as PublicKeyCredential | null;
    if (credential == null) {
      throw new Error(this.i18nService.t("keykeeperSecondStepNoKeyReturned"));
    }

    const response = credential.response as AuthenticatorAttestationResponse;
    const answer = (await this.apiService.send(
      "PUT",
      "/two-factor/webauthn",
      {
        id,
        name,
        userVerificationToken,
        deviceResponse: {
          id: credential.id,
          rawId: Fido2Utils.arrayToString(Fido2Utils.bufferSourceToUint8Array(credential.rawId)),
          type: credential.type,
          extensions: credential.getClientExtensionResults(),
          response: {
            AttestationObject: Fido2Utils.arrayToString(
              Fido2Utils.bufferSourceToUint8Array(response.attestationObject),
            ),
            clientDataJson: Fido2Utils.arrayToString(
              Fido2Utils.bufferSourceToUint8Array(response.clientDataJSON),
            ),
            transports: response.getTransports(),
          },
        },
      },
      true,
      true,
    )) as { keykeeperRecoveryCode?: string; KeykeeperRecoveryCode?: string } | null;

    return {
      recoveryCode: answer?.keykeeperRecoveryCode ?? answer?.KeykeeperRecoveryCode ?? null,
    };
  }

  private async attempt(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await action();
    } catch (e) {
      this.showPlainError(e);
    } finally {
      this.busy.set(false);
    }
  }

  private showPlainError(e: unknown): void {
    const message = plainErrorMessage(e);
    this.error.set(message);
    this.toastService.showToast({ variant: "error", title: "", message });
  }

  /** Draws the authenticator's QR code with upstream's QRious, if it loads. */
  private async drawQrCode(secretKey: string): Promise<void> {
    if (qrious() == null) {
      await new Promise<void>((resolve) => {
        const script = document.createElement("script");
        script.src = "scripts/qrious.min.js";
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => resolve();
        this.held.qrScript = script;
        document.body.appendChild(script);
      });
    }
    const email = this.held.email;
    const env = await firstValueFrom(this.environmentService.environment$);
    const issuer = new URL(env.getWebVaultUrl()).host;
    this.ngZone.runOutsideAngular(() => {
      setTimeout(() => {
        const QRious = qrious();
        if (QRious == null) {
          return;
        }
        new QRious({
          element: document.getElementById("keykeeper-second-step-qr"),
          value:
            `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}` +
            `?secret=${encodeURIComponent(secretKey)}&issuer=${encodeURIComponent(issuer)}`,
          size: 160,
        });
      });
    });
  }
}
