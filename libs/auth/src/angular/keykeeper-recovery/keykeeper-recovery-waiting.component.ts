// Keykeeper: the waiting page (DESIGN.md, "The recovery code (D47.1)",
// "Using it", step 5, and "A lost second step (D47.4)"): when the vault opens
// on this device, in the person's locale and time zone, and that their email
// and devices were told and can cancel it. It asks how the request stands when
// it opens and every minute while it's open; canceled or ended, it says why in
// the server's words, with Start again, and forgets the request. Once the wait
// is over, Continue: a lost second step's asks for the master password and
// signs in; the recovery code's goes on to its words again, which open the
// vault (KeykeeperRecoveryFinishComponent).

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { Router } from "@angular/router";

import {
  LoginStrategyServiceAbstraction,
  LoginSuccessHandlerService,
  PasswordLoginCredentials,
} from "@bitwarden/auth/common";
import {
  keykeeperParseServerDate,
  keykeeperRecoveryEnded,
  keykeeperRecoveryErrorText,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  DialogService,
  FormFieldModule,
  IconButtonModule,
  InputModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperRecoveryFinishSignIn } from "./keykeeper-recovery-flow";
import {
  KEYKEEPER_RECOVERY_ROUTES,
  KeykeeperRecoveryInProgress,
  KeykeeperRecoveryService,
  keykeeperRecoveryWhen,
} from "./keykeeper-recovery.service";

/** How often the page asks how the request stands. */
export const KEYKEEPER_RECOVERY_POLL_MS = 60_000;

type WaitingPhase = "waiting" | "over" | "password" | "ended";

@Component({
  selector: "auth-keykeeper-recovery-waiting",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    I18nPipe,
    AsyncActionsModule,
    ButtonModule,
    CalloutModule,
    FormFieldModule,
    IconButtonModule,
    InputModule,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-recovery-waiting">
      @switch (phase()) {
        @case ("ended") {
          <bit-callout type="warning" [title]="null" data-testid="keykeeper-recovery-ended">
            {{ endedMessage() }}
          </bit-callout>
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="keykeeper-recovery-start-again"
            (click)="startAgain()"
          >
            {{ "keykeeperRecoveryStartAgain" | i18n }}
          </button>
        }

        @case ("waiting") {
          <p bitTypography="body1" class="tw-mb-4" data-testid="keykeeper-recovery-opens">
            {{ opensText() }}
          </p>
          @if (request()?.endsTwoStep) {
            <p bitTypography="body1" class="tw-mb-4" data-testid="keykeeper-recovery-ends-two-step">
              {{ "keykeeperRecoveryWaitingEndsTwoStep" | i18n }}
            </p>
          }
        }

        @case ("over") {
          <p bitTypography="body1" class="tw-mb-4" data-testid="keykeeper-recovery-wait-over">
            {{ "keykeeperRecoveryWaitOver" | i18n }}
          </p>
          @if (request()?.endsTwoStep) {
            <p bitTypography="body1" class="tw-mb-4" data-testid="keykeeper-recovery-ends-two-step">
              {{ "keykeeperRecoveryWaitingEndsTwoStep" | i18n }}
            </p>
          }
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="keykeeper-recovery-continue"
            (click)="continueAfterWait()"
          >
            {{ "continue" | i18n }}
          </button>
        }

        @case ("password") {
          <form [formGroup]="passwordForm" [bitSubmit]="signIn">
            <p bitTypography="body1" class="tw-mb-4">
              {{ "keykeeperRecoveryMasterPasswordAgain" | i18n }}
            </p>
            <bit-form-field>
              <bit-label>{{ "masterPass" | i18n }}</bit-label>
              <input
                bitInput
                type="password"
                autocomplete="current-password"
                formControlName="masterPassword"
                data-testid="keykeeper-recovery-master-password"
              />
              <button type="button" bitIconButton bitSuffix bitPasswordInputToggle></button>
            </bit-form-field>
            <button
              type="submit"
              bitButton
              bitFormButton
              block
              buttonType="primary"
              data-testid="keykeeper-recovery-sign-in"
            >
              {{ "logIn" | i18n }}
            </button>
          </form>
        }
      }

      @if (error(); as text) {
        <bit-callout
          type="danger"
          [title]="null"
          class="tw-mt-4"
          data-testid="keykeeper-recovery-waiting-error"
        >
          {{ text }}
        </bit-callout>
      }
    </div>
  `,
})
export class KeykeeperRecoveryWaitingComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);
  private readonly loginStrategyService = inject(LoginStrategyServiceAbstraction);
  private readonly loginSuccessHandlerService = inject(LoginSuccessHandlerService);
  private readonly dialogService = inject(DialogService);
  private readonly platformUtilsService = inject(PlatformUtilsService);
  private readonly environmentService = inject(EnvironmentService);
  private readonly recovery = inject(KeykeeperRecoveryService);

  protected readonly request = signal<KeykeeperRecoveryInProgress | null>(null);
  protected readonly phase = signal<WaitingPhase>("waiting");
  protected readonly endedMessage = signal("");
  protected readonly error = signal<string | null>(null);

  protected readonly passwordForm = inject(FormBuilder).nonNullable.group({
    masterPassword: ["", [Validators.required]],
  });

  protected readonly opensText = computed(() => {
    const when = keykeeperRecoveryWhen(this.request()?.endsAt, this.i18nService.translationLocale);
    return when == null
      ? ""
      : this.i18nService.t("keykeeperRecoveryWaitingOpens", when.date, when.time);
  });

  /**
   * The poll's timer, and the server's clock less this device's from the
   * last answer.
   */
  private readonly polling: {
    timer: ReturnType<typeof setInterval> | null;
    skewMs: number;
  } = { timer: null, skewMs: 0 };

  async ngOnInit(): Promise<void> {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
    const current = this.recovery.inProgress();
    if (current?.id == null || current.token == null || current.endsAt == null) {
      // A reload: the sign-in page offers the request again ("Go to it").
      await this.router.navigate(["/login"]);
      return;
    }
    this.request.set(current);
    this.checkWait();
    await this.poll();
    this.polling.timer = setInterval(() => void this.poll(), KEYKEEPER_RECOVERY_POLL_MS);
  }

  ngOnDestroy(): void {
    this.stop();
  }

  /** Asks how the request stands. */
  private async poll(): Promise<void> {
    if (this.phase() === "ended") {
      return;
    }
    try {
      const status = await this.recovery.status();
      const serverNow = keykeeperParseServerDate(status.serverDate);
      if (serverNow != null) {
        this.polling.skewMs = serverNow - Date.now();
      }
      if (keykeeperRecoveryEnded(status)) {
        await this.end(status.message ?? this.i18nService.t("keykeeperRecoveryEnded"));
        return;
      }
      // The server's end is the one that counts: it moves later only for
      // time the server was down (DESIGN.md, "Waits").
      const current = this.request();
      if (
        current != null &&
        keykeeperParseServerDate(status.endsAt) != null &&
        status.endsAt !== current.endsAt
      ) {
        this.request.set({ ...current, endsAt: status.endsAt });
      }
      // An admin's reset of two-step login takes that part out of it.
      const latest = this.request();
      if (
        latest != null &&
        status.endsTwoStep != null &&
        status.endsTwoStep !== latest.endsTwoStep
      ) {
        this.request.set({ ...latest, endsTwoStep: status.endsTwoStep });
      }
      this.checkWait();
    } catch (e) {
      if (e instanceof ErrorResponse && e.statusCode === 404) {
        await this.end(keykeeperRecoveryErrorText(e));
        return;
      }
      // Offline for a moment, or too many asks: ask again next time.
      this.checkWait();
    }
  }

  /** Once `endsAt` has passed (by the server's clock), the wait is over. */
  private checkWait(): void {
    const endsAt = keykeeperParseServerDate(this.request()?.endsAt);
    if (
      this.phase() === "waiting" &&
      endsAt != null &&
      Date.now() + this.polling.skewMs >= endsAt
    ) {
      this.phase.set("over");
    }
  }

  private async end(message: string): Promise<void> {
    this.stop();
    this.phase.set("ended");
    this.endedMessage.set(message);
    await this.recovery.forget();
  }

  private stop(): void {
    if (this.polling.timer != null) {
      clearInterval(this.polling.timer);
      this.polling.timer = null;
    }
  }

  /** Continue, once the wait is over. */
  protected async continueAfterWait(): Promise<void> {
    this.error.set(null);
    if (this.request()?.kind === "second-step") {
      this.phase.set("password");
      return;
    }
    await this.continueWithRecoveryCode();
  }

  /**
   * After the wait, for the recovery code: the words again, opening the
   * vault, a new master password and recovery code, and finishing (DESIGN.md,
   * "The recovery code (D47.1)", "Using it", from step 6), on a page of its own.
   */
  protected async continueWithRecoveryCode(): Promise<void> {
    this.stop();
    await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.finish]);
  }

  /** A lost second step's end: the master password again, with the request. */
  protected readonly signIn = async (): Promise<void> => {
    const current = this.request();
    this.passwordForm.markAllAsTouched();
    if (current?.id == null || current.token == null || this.passwordForm.invalid) {
      return;
    }
    this.error.set(null);
    const credentials = new PasswordLoginCredentials(
      current.email,
      this.passwordForm.controls.masterPassword.value,
    );
    credentials.keykeeperRecovery = { id: current.id, token: current.token };
    try {
      const result = await this.loginStrategyService.logIn(credentials);
      if (result.keykeeperRecovery?.stage === "waiting") {
        // Not yet, by the server's clock.
        await this.recovery.record(result.keykeeperRecovery);
        this.request.set(this.recovery.inProgress());
        this.phase.set("waiting");
        return;
      }
      this.stop();
      await keykeeperRecoveryFinishSignIn(result, {
        recovery: this.recovery,
        router: this.router,
        loginSuccessHandlerService: this.loginSuccessHandlerService,
        i18nService: this.i18nService,
        dialogService: this.dialogService,
        platformUtilsService: this.platformUtilsService,
        environmentService: this.environmentService,
      });
    } catch (e) {
      this.error.set(keykeeperRecoveryErrorText(e));
    }
  };

  protected async startAgain(): Promise<void> {
    const kind = this.request()?.kind;
    const email = this.request()?.email ?? "";
    if (kind === "code") {
      await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.forgot], {
        queryParams: email ? { email } : {},
      });
      return;
    }
    await this.router.navigate(["/login"]);
  }
}
