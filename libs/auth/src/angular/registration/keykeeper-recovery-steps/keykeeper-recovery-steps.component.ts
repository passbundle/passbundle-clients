// Keykeeper: orchestrates the personal sign-up steps after the master password
// form and before the account is created (DESIGN.md, "Strict: no way back
// (D54)" and "The recovery code (D47.1)").

import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
} from "@angular/core";

import { PasswordInputResult } from "../../input-password/password-input-result";
import {
  KeykeeperRegistrationFinishOptions,
  KeykeeperRegistrationRecoveryCode,
} from "../registration-finish/registration-finish.service";

import {
  KeykeeperForgotPasswordChoice,
  KeykeeperForgotPasswordStepComponent,
} from "./keykeeper-forgot-password-step.component";
import { KeykeeperRecoveryCodeStepComponent } from "./keykeeper-recovery-code-step.component";
import { KeykeeperRecoveryStepsService } from "./keykeeper-recovery-steps.service";

const RecoveryFlowStep = Object.freeze({
  Choose: "choose",
  Code: "code",
} as const);
type RecoveryFlowStep = (typeof RecoveryFlowStep)[keyof typeof RecoveryFlowStep];

@Component({
  selector: "auth-keykeeper-recovery-steps",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KeykeeperForgotPasswordStepComponent, KeykeeperRecoveryCodeStepComponent],
  template: `
    @if (step() === Step.Choose) {
      <auth-keykeeper-forgot-password-step
        [sendsEmail]="sendsEmail()"
        [submitting]="submitting()"
        [initialChoice]="rememberedChoice()"
        (back)="onBackToPasswordForm()"
        (chooseKeep)="onContinueToRecoveryCode()"
        (pickedStrict)="onPickedStrict()"
        (turnOnStrict)="onTurnOnStrict()"
      ></auth-keykeeper-forgot-password-step>
    } @else {
      <auth-keykeeper-recovery-code-step
        [email]="email()"
        [passwordInputResult]="passwordInputResult()"
        [sendsEmail]="sendsEmail()"
        [submitting]="submitting()"
        (back)="onBackToChooseStep()"
        (verified)="onRecoveryCodeVerified($event)"
      ></auth-keykeeper-recovery-code-step>
    }
  `,
})
export class KeykeeperRecoveryStepsComponent implements OnInit, OnDestroy {
  private readonly recoveryStepsService = inject(KeykeeperRecoveryStepsService);

  readonly email = input.required<string>();
  readonly passwordInputResult = input.required<PasswordInputResult>();
  readonly submitting = input<boolean>(false);

  readonly back = output<void>();
  readonly complete = output<KeykeeperRegistrationFinishOptions>();

  protected readonly Step = RecoveryFlowStep;
  protected readonly step = signal<RecoveryFlowStep>(RecoveryFlowStep.Choose);
  protected readonly sendsEmail = signal<boolean>(true);
  protected readonly rememberedChoice = signal<KeykeeperForgotPasswordChoice | null>(null);

  async ngOnInit(): Promise<void> {
    this.recoveryStepsService.discardPreparedCode();
    this.sendsEmail.set(await this.recoveryStepsService.fetchSendsEmail());
  }

  ngOnDestroy(): void {
    this.recoveryStepsService.discardPreparedCode();
  }

  protected onBackToPasswordForm(): void {
    this.recoveryStepsService.discardPreparedCode();
    this.back.emit();
  }

  protected onContinueToRecoveryCode(): void {
    this.rememberedChoice.set(KeykeeperForgotPasswordChoice.Keep);
    this.step.set(RecoveryFlowStep.Code);
  }

  protected onBackToChooseStep(): void {
    this.step.set(RecoveryFlowStep.Choose);
  }

  protected onPickedStrict(): void {
    // Going back and picking Strict throws away any code already shown and its user key.
    this.rememberedChoice.set(KeykeeperForgotPasswordChoice.Strict);
    this.recoveryStepsService.discardPreparedCode();
  }

  protected onTurnOnStrict(): void {
    this.recoveryStepsService.discardPreparedCode();
    this.complete.emit({ strict: true });
  }

  protected onRecoveryCodeVerified(recoveryCode: KeykeeperRegistrationRecoveryCode): void {
    this.complete.emit({ recoveryCode });
  }
}
