// Keykeeper: account recovery's ways out of upstream's two-step screen
// (DESIGN.md, "The recovery code (D47.1)", "Using it", step 3, and "A lost
// second step (D47.4)"):
//
// - on the recovery code's second step, "I lost my second step too", where
//   the server allows it (not on a server without email, nor for someone a
//   two-step rule covers): the first step again without a second step, which
//   goes on to the code by email;
// - after a password sign-in, "I lost my second step", on a server that sends
//   email: its own page, which offers the two-step recovery code first.

import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { LoginStrategyServiceAbstraction } from "@bitwarden/auth/common";
import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";
import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { LinkModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperRecoveryNext } from "./keykeeper-recovery-flow";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";

@Component({
  selector: "auth-keykeeper-two-step-recovery-ways",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [I18nPipe, LinkModule],
  template: `
    @if (offer() === "too") {
      <button
        type="button"
        bitLink
        linkType="primary"
        class="tw-justify-self-center"
        data-testid="keykeeper-lost-second-step-too"
        [disabled]="sending()"
        (click)="lostSecondStepToo()"
      >
        {{ "keykeeperLostSecondStepToo" | i18n }}
      </button>
    }
    @if (offer() === "lost") {
      <button
        type="button"
        bitLink
        linkType="primary"
        class="tw-justify-self-center"
        data-testid="keykeeper-lost-second-step"
        (click)="lostSecondStep()"
      >
        {{ "keykeeperLostSecondStep" | i18n }}
      </button>
    }
    @if (error(); as text) {
      <p
        class="tw-mb-0 tw-text-center tw-text-sm tw-text-danger"
        role="alert"
        data-testid="keykeeper-two-step-recovery-error"
      >
        {{ text }}
      </p>
    }
  `,
})
export class KeykeeperTwoStepRecoveryWaysComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly loginStrategyService = inject(LoginStrategyServiceAbstraction);
  private readonly recovery = inject(KeykeeperRecoveryService);

  /** Which way is offered: "too" on the recovery code's path, "lost" after a password. */
  protected readonly offer = signal<"too" | "lost" | null>(null);
  protected readonly sending = signal(false);
  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const authType = await firstValueFrom(this.loginStrategyService.currentAuthType$);
    if (authType === AuthenticationType.KeykeeperRecoveryCode) {
      this.offer.set(this.recovery.inProgress()?.lostSecondStep ? "too" : null);
    } else if (authType === AuthenticationType.Password && (await this.recovery.sendsEmail())) {
      this.offer.set("lost");
    }
  }

  /** "I lost my second step too": the first step again, without a second step. */
  protected async lostSecondStepToo(): Promise<void> {
    this.error.set(null);
    this.sending.set(true);
    try {
      const result = await this.loginStrategyService.logInKeykeeperRecovery({
        lostSecondStep: true,
      });
      await keykeeperRecoveryNext(result, { recovery: this.recovery, router: this.router });
    } catch (e) {
      this.error.set(keykeeperRecoveryErrorText(e));
    } finally {
      this.sending.set(false);
    }
  }

  protected async lostSecondStep(): Promise<void> {
    await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.lostSecondStep]);
  }
}
