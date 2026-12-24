// Keykeeper: after the wait, in the web vault (DESIGN.md, "The recovery code
// (D47.1)", "Using it", steps 6 to 8, and "Finishing"). The waiting page's
// Continue comes here: the 12 words again (read and refused as the first
// time; the device never kept them), which open the vault; a new master
// password by the rules and the person's organizations' master password
// policy, with the account's KDF settings; a new recovery code
// for the same user key, shown and checked as at sign-up; and finishing,
// which signs this device in. Every refusal is said in the server's words; a
// request that ended or was canceled is forgotten, with Start again. A save
// the server made without signing in (single sign-on, a two-step rule) says
// the new master password is set, and goes on to the sign-in page.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { Router } from "@angular/router";

import { LoginSuccessHandlerService } from "@bitwarden/auth/common";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import {
  keykeeperNewSheetSentence,
  keykeeperWithNewSheetSentence,
} from "@bitwarden/common/auth/keykeeper/new-sheet";
import { KeykeeperRecoverySaved } from "@bitwarden/common/auth/keykeeper/recovery-release";
import {
  keykeeperRecoveryEnded,
  keykeeperRecoveryErrorText,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserKey } from "@bitwarden/common/types/key";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  AnonLayoutWrapperDataService,
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  DialogService,
  FormFieldModule,
  InputModule,
  TypographyModule,
} from "@bitwarden/components";
import { readRecoveryCode } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { KdfConfig } from "@bitwarden/legacy-crypto";
import { I18nPipe } from "@bitwarden/ui-common";

import {
  InputPasswordComponent,
  InputPasswordFlow,
} from "../input-password/input-password.component";
import { PasswordInputResult } from "../input-password/password-input-result";
import { KeykeeperRecoveryCodeStepComponent } from "../registration/keykeeper-recovery-steps/keykeeper-recovery-code-step.component";
import { KeykeeperNewRecoveryCode } from "../registration/keykeeper-recovery-steps/keykeeper-recovery-steps.service";

import { recoveryWordsRefusalText } from "./keykeeper-recovery-code.component";
import {
  KeykeeperRecoveryFinishService,
  KeykeeperRecoveryNotOpenedError,
  KeykeeperRecoveryWrapGoneError,
} from "./keykeeper-recovery-finish.service";
import { keykeeperRecoveryFinishSignIn } from "./keykeeper-recovery-flow";
import {
  KEYKEEPER_RECOVERY_ROUTES,
  KeykeeperRecoveryInProgress,
  KeykeeperRecoveryService,
} from "./keykeeper-recovery.service";

type FinishPhase = "words" | "password" | "code" | "saved" | "ended";

@Component({
  selector: "auth-keykeeper-recovery-finish",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    I18nPipe,
    AsyncActionsModule,
    ButtonModule,
    CalloutModule,
    FormFieldModule,
    InputModule,
    TypographyModule,
    InputPasswordComponent,
    KeykeeperRecoveryCodeStepComponent,
  ],
  template: `
    <div data-testid="keykeeper-recovery-finish">
      @switch (phase()) {
        @case ("words") {
          <form
            [formGroup]="wordsForm"
            [bitSubmit]="open"
            autocomplete="off"
            data-testid="keykeeper-recovery-finish-words-form"
          >
            <p bitTypography="body1" class="tw-mb-4">
              {{ "keykeeperRecoveryWordsAgain" | i18n }}
            </p>
            <bit-form-field [disableMargin]="wordsError() != null">
              <bit-label>{{ "keykeeperRecoveryWordsLabel" | i18n }}</bit-label>
              <textarea
                bitInput
                rows="4"
                formControlName="words"
                autocomplete="off"
                autocapitalize="off"
                [spellcheck]="false"
                class="tw-font-mono"
                data-testid="keykeeper-recovery-finish-words"
                [attr.aria-describedby]="
                  wordsError() ? 'keykeeper-recovery-finish-words-error' : null
                "
              ></textarea>
            </bit-form-field>
            @if (wordsError(); as text) {
              <p
                id="keykeeper-recovery-finish-words-error"
                class="tw-mb-4 tw-mt-1 tw-text-sm tw-text-danger"
                role="alert"
                data-testid="keykeeper-recovery-finish-words-error"
              >
                {{ text }}
              </p>
            }
            <button
              type="submit"
              bitButton
              bitFormButton
              block
              buttonType="primary"
              data-testid="keykeeper-recovery-finish-open"
            >
              {{ "continue" | i18n }}
            </button>
          </form>
        }

        @case ("saved") {
          @if (singleSignOn(); as sentence) {
            <p bitTypography="body1" class="tw-mb-4" data-testid="keykeeper-recovery-finish-sso">
              {{ sentence }}
            </p>
          }
          <bit-callout type="success" [title]="null" data-testid="keykeeper-recovery-finish-saved">
            {{
              (savedAfterRefusal()
                ? "keykeeperRecoveryFinishSavedAfterAll"
                : "keykeeperRecoveryNewMasterPasswordSet"
              ) | i18n
            }}
          </bit-callout>
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="keykeeper-recovery-finish-sign-in"
            (click)="goToSignIn()"
          >
            {{ "logIn" | i18n }}
          </button>
        }

        @case ("ended") {
          <bit-callout type="warning" [title]="null" data-testid="keykeeper-recovery-finish-ended">
            {{ endedMessage() }}
          </bit-callout>
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="keykeeper-recovery-finish-start-again"
            (click)="startAgain()"
          >
            {{ "keykeeperRecoveryStartAgain" | i18n }}
          </button>
        }
      }

      <!-- The new master password stays mounted while the code is shown, so Back keeps it. -->
      @if (kdfConfig(); as kdf) {
        <div [hidden]="phase() !== 'password'" data-testid="keykeeper-recovery-finish-password">
          <auth-input-password
            [flow]="InputPasswordFlow.KeykeeperRecovery"
            [email]="email()"
            [keykeeperKdfConfig]="kdf"
            [masterPasswordPolicyOptions]="policy() ?? undefined"
            [primaryButtonText]="{ key: 'continue' }"
            (onPasswordFormSubmit)="passwordChosen($event)"
          ></auth-input-password>
        </div>
      }
      @if (codeShown() && userKey(); as key) {
        <div [hidden]="phase() !== 'code'" data-testid="keykeeper-recovery-finish-code">
          <auth-keykeeper-recovery-code-step
            [email]="email()"
            [userKey]="key"
            [sendsEmail]="sendsEmail()"
            [submitting]="submitting()"
            (back)="backToPassword()"
            (verifiedNewCode)="finish($event)"
          ></auth-keykeeper-recovery-code-step>
        </div>
      }

      @if (error(); as text) {
        <bit-callout
          type="danger"
          [title]="null"
          class="tw-mt-4"
          data-testid="keykeeper-recovery-finish-error"
        >
          {{ text }}
        </bit-callout>
      }
    </div>
  `,
})
export class KeykeeperRecoveryFinishComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);
  private readonly logService = inject(LogService);
  private readonly loginSuccessHandlerService = inject(LoginSuccessHandlerService);
  private readonly dialogService = inject(DialogService);
  private readonly platformUtilsService = inject(PlatformUtilsService);
  private readonly environmentService = inject(EnvironmentService);
  private readonly recovery = inject(KeykeeperRecoveryService);
  private readonly finishService = inject(KeykeeperRecoveryFinishService);
  private readonly layout = inject(AnonLayoutWrapperDataService, { optional: true });
  // The breach check's result, kept once the password is saved.
  private readonly recheck = inject(KeykeeperMasterPasswordRecheck, { optional: true });

  protected readonly InputPasswordFlow = InputPasswordFlow;

  protected readonly request = signal<KeykeeperRecoveryInProgress | null>(null);
  protected readonly email = computed(() => this.request()?.email ?? "");
  protected readonly phase = signal<FinishPhase>("words");
  /** The device's own refusal of the typed words. */
  protected readonly wordsError = signal<string | null>(null);
  /** The server's refusal, or the vault not opening. */
  protected readonly error = signal<string | null>(null);
  protected readonly endedMessage = signal("");
  protected readonly singleSignOn = signal<string | null>(null);
  /** Saved, though what followed the save was refused (review RW2-2). */
  protected readonly savedAfterRefusal = signal(false);
  protected readonly submitting = signal(false);
  protected readonly sendsEmail = signal(true);
  protected readonly codeShown = signal(false);
  protected readonly userKey = signal<UserKey | null>(null);
  protected readonly kdfConfig = signal<KdfConfig | null>(null);
  /** The organizations' master password policy, on top of the rules. */
  protected readonly policy = signal<MasterPasswordPolicyOptions | null>(null);

  protected readonly wordsForm = inject(FormBuilder).nonNullable.group({ words: [""] });

  /** The new master password, in memory until finishing is over. */
  private readonly password = signal<PasswordInputResult | null>(null);

  async ngOnInit(): Promise<void> {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
    const current = this.recovery.inProgress();
    if (current?.id == null || current.token == null || current.kind !== "code") {
      // A reload: the sign-in page offers the request again ("Go to it").
      await this.router.navigate(["/login"]);
      return;
    }
    this.request.set(current);
    try {
      this.sendsEmail.set(await this.recovery.sendsEmail());
    } catch {
      // The sheet then says what it says with email.
    }
  }

  /**
   * Leaving the page before finishing (Back, the logo, another sign-in in
   * this tab): the opened vault, the proof, the request's token, and the
   * recovery session go from memory. The request kept with its release stays
   * until its end, so the page can be opened again.
   */
  ngOnDestroy(): void {
    this.finishService.clear();
  }

  /** The words again: the vault opens, or the wait isn't over, or a refusal. */
  protected readonly open = async (): Promise<void> => {
    this.wordsError.set(null);
    this.error.set(null);
    const current = this.request();
    if (current?.id == null || current.token == null) {
      return;
    }
    const reading = readRecoveryCode(this.wordsForm.controls.words.value);
    if (!("canonical" in reading)) {
      this.wordsError.set(
        recoveryWordsRefusalText(reading, (key, ...args) => this.i18nService.t(key, ...args)),
      );
      return;
    }

    try {
      const outcome = await this.finishService.comeBack(
        { email: current.email, id: current.id, token: current.token },
        reading.canonical,
      );
      if ("waiting" in outcome) {
        // Not yet, by the server's clock.
        await this.recovery.record(outcome.waiting);
        await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.waiting]);
        return;
      }
      this.wordsForm.reset();
      this.userKey.set(this.finishService.userKey());
      this.kdfConfig.set(this.finishService.kdfConfig());
      this.policy.set(this.finishService.masterPasswordPolicy());
      this.show("password");
    } catch (e) {
      if (e instanceof KeykeeperRecoveryNotOpenedError) {
        this.error.set(this.i18nService.t("keykeeperRecoveryDidntOpen"));
        return;
      }
      if (e instanceof KeykeeperRecoveryWrapGoneError) {
        await this.end(this.i18nService.t("keykeeperRecoveryWrapGone"));
        return;
      }
      await this.refused(e);
    }
  };

  /** The new master password checked out: the new recovery code next. */
  protected passwordChosen(result: PasswordInputResult): void {
    this.password.set(result);
    this.error.set(null);
    this.codeShown.set(true);
    this.show("code");
  }

  protected backToPassword(): void {
    this.error.set(null);
    this.show("password");
  }

  /** The new code's two words checked out: finishing. */
  protected async finish(code: KeykeeperNewRecoveryCode): Promise<void> {
    const password = this.password();
    if (password == null || this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    try {
      const result = await this.finishService.finish(password, code);
      if (result.keykeeperRecoverySaved != null) {
        await this.saved(result.keykeeperRecoverySaved, password);
        return;
      }
      await this.signedIn(result, password);
    } catch (e) {
      await this.refused(e);
    } finally {
      this.submitting.set(false);
    }
  }

  /** Signed in with the new master password: nothing of the recovery stays. */
  private async signedIn(result: AuthResult, password: PasswordInputResult): Promise<void> {
    this.letGo();
    try {
      await this.recheck?.committed(result.userId, password.keykeeperBreachUnchecked === true);
    } catch (e) {
      this.logService.error("Keykeeper: couldn't keep the master password's check", e);
    }
    await keykeeperRecoveryFinishSignIn(result, {
      recovery: this.recovery,
      router: this.router,
      loginSuccessHandlerService: this.loginSuccessHandlerService,
      i18nService: this.i18nService,
      dialogService: this.dialogService,
      platformUtilsService: this.platformUtilsService,
      environmentService: this.environmentService,
    });
  }

  /** Saved without signing in: the new master password is set, and signing in comes next. */
  private async saved(
    saved: KeykeeperRecoverySaved,
    password: PasswordInputResult | null,
  ): Promise<void> {
    const email = this.email();
    this.letGo();
    await this.recovery.forget();
    // Its first sign-in here asks the breach check again, as a new account's does.
    if (password?.keykeeperBreachUnchecked === true && email !== "") {
      void this.recheck?.newAccountUnchecked(email);
    }
    this.singleSignOn.set(saved.singleSignOn);
    this.show("saved");
  }

  /**
   * A refusal in the server's words. When the request has ended (canceled,
   * expired, or gone, as its status says), it's forgotten, with Start again.
   * Once the new code's sheet was shown ("A new sheet replaces this one"),
   * it also says the new one wasn't saved and the old one still works, which
   * Start again needs, or, when no answer came, to keep both. When the status
   * says the request is done, the finish was saved and only what follows it
   * was refused (an organization's notice, the sign-in itself): the new
   * master password and recovery code are what the server keeps, so it says
   * so, with sign-in next (review RW2-2).
   */
  private async refused(e: unknown): Promise<void> {
    // Where the request stands, asked once: not after too many requests.
    const where =
      e instanceof ErrorResponse && e.statusCode !== 429 ? await this.where() : "unknown";
    if (where === "done" && this.codeShown()) {
      this.savedAfterRefusal.set(true);
      await this.saved({ singleSignOn: null }, this.password());
      return;
    }
    let text = keykeeperRecoveryErrorText(e);
    if (this.codeShown()) {
      text = keykeeperWithNewSheetSentence(
        text,
        keykeeperNewSheetSentence(e, { path: "code", sent: true }, (key) =>
          this.i18nService.t(key),
        ),
      );
    }
    if (where === "done" || where === "ended") {
      await this.end(text);
      return;
    }
    this.error.set(text);
  }

  /**
   * Where the request stands, by its status: "done" (its finish was saved),
   * "ended" (canceled, expired, or gone), "open", or "unknown" when the status
   * can't be had.
   */
  private async where(): Promise<"done" | "ended" | "open" | "unknown"> {
    try {
      const status = await this.recovery.status();
      if (status.stage === "done") {
        return "done";
      }
      return keykeeperRecoveryEnded(status) ? "ended" : "open";
    } catch (e) {
      return e instanceof ErrorResponse && e.statusCode === 404 ? "ended" : "unknown";
    }
  }

  private async end(message: string): Promise<void> {
    this.letGo();
    this.endedMessage.set(message);
    this.show("ended");
    await this.recovery.forget();
  }

  /** Drops the opened vault and the new master password from memory. */
  private letGo(): void {
    this.finishService.clear();
    this.password.set(null);
    this.userKey.set(null);
    this.kdfConfig.set(null);
    this.policy.set(null);
    this.codeShown.set(false);
    this.error.set(null);
  }

  private show(phase: FinishPhase): void {
    this.phase.set(phase);
    switch (phase) {
      case "password":
        this.layout?.setAnonLayoutWrapperData({
          pageTitle: { key: "keykeeperRecoveryNewMasterPasswordTitle" },
          pageSubtitle: null,
          hidePageIcon: false,
          maxWidth: "md",
        });
        break;
      case "code":
        // The sheet has its own title, as at sign-up.
        this.layout?.setAnonLayoutWrapperData({
          pageTitle: null,
          pageSubtitle: null,
          hidePageIcon: true,
          maxWidth: "4xl",
        });
        break;
      default:
        this.layout?.setAnonLayoutWrapperData({
          pageTitle: null,
          pageSubtitle: null,
          hidePageIcon: false,
          maxWidth: "md",
        });
    }
  }

  protected async goToSignIn(): Promise<void> {
    const email = this.email();
    await this.router.navigate(["/login"], { queryParams: email ? { email } : {} });
  }

  protected async startAgain(): Promise<void> {
    const email = this.email();
    await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.forgot], {
      queryParams: email ? { email } : {},
    });
  }
}
