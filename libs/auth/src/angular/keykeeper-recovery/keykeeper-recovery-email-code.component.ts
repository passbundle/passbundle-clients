// Keykeeper: the code by email (DESIGN.md, "The recovery code (D47.1)",
// "Using it", step 4, and "A lost second step (D47.4)"): "Enter the code we
// sent to your email." with the masked address, an 8-digit field, Continue,
// and "Send another code". The server's refusals say what went wrong, in its
// words. The right code starts the wait.

import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { Router } from "@angular/router";

import {
  LoginStrategyServiceAbstraction,
  LoginStrategySessionTimeoutService,
  LoginSuccessHandlerService,
} from "@bitwarden/auth/common";
import {
  keykeeperParseServerDate,
  keykeeperRecoveryErrorText,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  DialogService,
  FormFieldModule,
  InputModule,
  LinkModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperRecoveryFinishSignIn, keykeeperRecoveryNext } from "./keykeeper-recovery-flow";
import { KeykeeperRecoveryService } from "./keykeeper-recovery.service";

/** How often the open page keeps the sign-in's data from timing out. */
export const KEYKEEPER_RECOVERY_KEEP_ALIVE_MS = 60_000;
/** How long a code by email works, when the server didn't say. */
const EMAIL_CODE_LIFETIME_MS = 10 * 60_000;

/** A code from the email: 8 digits, spaces allowed while typing. */
export function readEmailCode(typed: string): string | null {
  const code = (typed ?? "").replace(/\s/g, "");
  return /^\d{8}$/.test(code) ? code : null;
}

@Component({
  selector: "auth-keykeeper-recovery-email-code",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    I18nPipe,
    AsyncActionsModule,
    ButtonModule,
    CalloutModule,
    FormFieldModule,
    InputModule,
    LinkModule,
    TypographyModule,
  ],
  template: `
    <form [formGroup]="form" [bitSubmit]="submit" data-testid="keykeeper-recovery-email-code">
      <p bitTypography="body1" class="tw-mb-1">
        {{ "keykeeperRecoveryEmailCodeSent" | i18n }}
      </p>
      @if (emailTo()) {
        <p
          bitTypography="body1"
          class="tw-mb-4 tw-break-all tw-font-semibold"
          data-testid="keykeeper-recovery-email-to"
        >
          {{ emailTo() }}
        </p>
      }

      <bit-form-field>
        <bit-label>{{ "keykeeperRecoveryEmailCodeLabel" | i18n }}</bit-label>
        <input
          bitInput
          type="text"
          inputmode="numeric"
          maxlength="12"
          autocomplete="one-time-code"
          formControlName="code"
          data-testid="keykeeper-recovery-email-code-input"
        />
      </bit-form-field>

      @if (error(); as text) {
        <bit-callout
          type="danger"
          [title]="null"
          class="tw-mb-4"
          data-testid="keykeeper-recovery-email-code-error"
        >
          {{ text }}
        </bit-callout>
      }
      @if (sentAgain()) {
        <p
          bitTypography="body2"
          class="tw-mb-4"
          role="status"
          data-testid="keykeeper-recovery-email-code-sent-again"
        >
          {{ "keykeeperRecoveryEmailCodeSentAgain" | i18n }}
        </p>
      }

      <div class="tw-grid tw-gap-3">
        <button
          type="submit"
          bitButton
          bitFormButton
          block
          buttonType="primary"
          data-testid="keykeeper-recovery-email-code-continue"
        >
          {{ "continue" | i18n }}
        </button>
        <button
          type="button"
          bitLink
          linkType="primary"
          class="tw-justify-self-center"
          data-testid="keykeeper-recovery-email-code-another"
          [disabled]="sending()"
          (click)="sendAnother()"
        >
          {{ "keykeeperRecoveryEmailCodeSendAnother" | i18n }}
        </button>
      </div>
    </form>
  `,
})
export class KeykeeperRecoveryEmailCodeComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);
  private readonly loginStrategyService = inject(LoginStrategyServiceAbstraction);
  private readonly sessionTimeout = inject(LoginStrategySessionTimeoutService);
  private readonly loginSuccessHandlerService = inject(LoginSuccessHandlerService);
  private readonly dialogService = inject(DialogService);
  private readonly platformUtilsService = inject(PlatformUtilsService);
  private readonly environmentService = inject(EnvironmentService);
  private readonly logService = inject(LogService);
  private readonly recovery = inject(KeykeeperRecoveryService);

  protected readonly form = inject(FormBuilder).nonNullable.group({ code: [""] });
  protected readonly emailTo = signal("");
  protected readonly error = signal<string | null>(null);
  protected readonly sentAgain = signal(false);
  protected readonly sending = signal(false);

  /** The timer that keeps the sign-in's data while the page is open, and when it opened. */
  private readonly keepAlive: { timer: ReturnType<typeof setInterval> | null; since: number } = {
    timer: null,
    since: 0,
  };

  async ngOnInit(): Promise<void> {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
    let current = this.recovery.inProgress();
    if (current?.id == null) {
      // The extension's popup closes while someone reads their email; opened
      // again, the sign-in's data is still there, and the request is kept on
      // this device by its email.
      const email = await this.loginStrategyService.getEmail();
      if (email && (await this.recovery.resume(email))) {
        current = this.recovery.inProgress();
      }
    }
    if (current?.id == null) {
      // A reload of the web vault: the sign-in's data went with the page.
      await this.router.navigate(["/login"]);
      return;
    }
    this.emailTo.set(current.emailTo ?? "");
    // Upstream keeps a sign-in's data 5 minutes; the code lasts 10. While
    // this page is open and the code still works, keep it.
    this.keepAlive.since = Date.now();
    this.keepAlive.timer = setInterval(
      () => void this.keepSignInData(),
      KEYKEEPER_RECOVERY_KEEP_ALIVE_MS,
    );
  }

  ngOnDestroy(): void {
    if (this.keepAlive.timer != null) {
      clearInterval(this.keepAlive.timer);
      this.keepAlive.timer = null;
    }
  }

  protected readonly submit = async (): Promise<void> => {
    this.error.set(null);
    this.sentAgain.set(false);
    const code = readEmailCode(this.form.controls.code.value);
    if (code == null) {
      this.error.set(this.i18nService.t("keykeeperRecoveryEmailCodeEightDigits"));
      return;
    }
    try {
      const result = await this.loginStrategyService.logInKeykeeperRecovery({ emailCode: code });
      await this.after(result);
    } catch (e) {
      this.error.set(keykeeperRecoveryErrorText(e));
    }
  };

  /** "Send another code": the same step without a code. */
  protected async sendAnother(): Promise<void> {
    this.error.set(null);
    this.sentAgain.set(false);
    this.sending.set(true);
    try {
      const result = await this.loginStrategyService.logInKeykeeperRecovery({ emailCode: "" });
      if (result.keykeeperRecovery?.stage === "email") {
        await this.recovery.record(result.keykeeperRecovery);
        this.emailTo.set(result.keykeeperRecovery.emailTo || this.emailTo());
        this.form.controls.code.setValue("");
        this.sentAgain.set(true);
      } else {
        await this.after(result);
      }
    } catch (e) {
      this.error.set(keykeeperRecoveryErrorText(e));
    } finally {
      this.sending.set(false);
    }
  }

  private async after(result: AuthResult): Promise<void> {
    if (await keykeeperRecoveryNext(result, { recovery: this.recovery, router: this.router })) {
      return;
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

  private async keepSignInData(): Promise<void> {
    const expiresAt =
      keykeeperParseServerDate(this.recovery.inProgress()?.expiresAt) ??
      this.keepAlive.since + EMAIL_CODE_LIFETIME_MS;
    if (Date.now() > expiresAt) {
      return;
    }
    try {
      await this.sessionTimeout.startSessionTimeout();
    } catch (e) {
      this.logService.error(e);
    }
  }
}
