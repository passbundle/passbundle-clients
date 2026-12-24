// Keykeeper: "I lost my second step" (DESIGN.md, "A lost second step
// (D47.4)"), reached from upstream's two-step screen after a password
// sign-in, in the web vault and the extension. It offers the two-step
// recovery code first, since that works at once; otherwise it sends the
// password sign-in again without a second step, and the server sends a code
// by email that starts a wait (7 days by default) that nobody at PassBundle
// can shorten.

import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import {
  LoginStrategyServiceAbstraction,
  LoginSuccessHandlerService,
} from "@bitwarden/auth/common";
import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { ClientType } from "@bitwarden/common/enums";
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
  LinkModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperRecoveryFinishSignIn, keykeeperRecoveryNext } from "./keykeeper-recovery-flow";
import { KeykeeperRecoveryService } from "./keykeeper-recovery.service";

@Component({
  selector: "auth-keykeeper-lost-second-step",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    I18nPipe,
    AsyncActionsModule,
    ButtonModule,
    CalloutModule,
    LinkModule,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-lost-second-step">
      <p bitTypography="body1" class="tw-mb-2">
        {{ "keykeeperLostSecondStepUseCodeInstead" | i18n }}
      </p>
      <button
        type="button"
        bitLink
        linkType="primary"
        class="tw-mb-6"
        data-testid="keykeeper-lost-second-step-use-code"
        (click)="useTwoStepRecoveryCode()"
      >
        {{ "keykeeperLostSecondStepUseCode" | i18n }}
      </button>

      @if (error(); as text) {
        <bit-callout
          type="danger"
          [title]="null"
          class="tw-mb-4"
          data-testid="keykeeper-lost-second-step-error"
        >
          {{ text }}
        </bit-callout>
      }

      <button
        type="button"
        bitButton
        block
        buttonType="primary"
        data-testid="keykeeper-lost-second-step-send"
        [bitAction]="start"
      >
        {{ "keykeeperLostSecondStepSendCode" | i18n }}
      </button>
    </div>
  `,
})
export class KeykeeperLostSecondStepComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);
  private readonly loginStrategyService = inject(LoginStrategyServiceAbstraction);
  private readonly loginSuccessHandlerService = inject(LoginSuccessHandlerService);
  private readonly dialogService = inject(DialogService);
  private readonly platformUtilsService = inject(PlatformUtilsService);
  private readonly environmentService = inject(EnvironmentService);
  private readonly recovery = inject(KeykeeperRecoveryService);

  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
    const email = await this.loginStrategyService.getEmail();
    if (!email) {
      // No password sign-in in progress (a reload, or it timed out).
      await this.router.navigate(["/login"]);
      return;
    }
    this.recovery.begin(email, "second-step");
  }

  /** Upstream's own two-step recovery code page, in the web vault. */
  protected async useTwoStepRecoveryCode(): Promise<void> {
    if (this.platformUtilsService.getClientType() === ClientType.Web) {
      await this.router.navigate(["/recover-2fa"]);
      return;
    }
    const env = await firstValueFrom(this.environmentService.environment$);
    this.platformUtilsService.launchUri(env.getWebVaultUrl() + "/#/recover-2fa");
  }

  /** The password sign-in again, without a second step. */
  protected readonly start = async (): Promise<void> => {
    this.error.set(null);
    try {
      const result = await this.loginStrategyService.logInKeykeeperRecovery({
        lostSecondStep: true,
      });
      if (await keykeeperRecoveryNext(result, { recovery: this.recovery, router: this.router })) {
        return;
      }
      // An account without two-step login just signs in.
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
}
