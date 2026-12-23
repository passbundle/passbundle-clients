// Keykeeper: the words (DESIGN.md, "The recovery code (D47.1)", "Using it",
// step 2): the email, filled in and editable, and a large field for the 12
// words. Nothing is said while they're typed. On Continue the device reads
// them (`readRecoveryCode`) and says its refusal's sentence under the field;
// nothing goes to the server until they check out. Then the proof, in memory
// only, and the grant's first step.

import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperRecoveryCodeLoginCredentials,
  LoginStrategyServiceAbstraction,
} from "@bitwarden/auth/common";
import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  FormFieldModule,
  InputModule,
  TypographyModule,
} from "@bitwarden/components";
import { readRecoveryCode, RecoveryCodeRefusal, recoveryProof } from "@bitwarden/key-management";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperRecoveryNext } from "./keykeeper-recovery-flow";
import { KeykeeperRecoveryService } from "./keykeeper-recovery.service";

/** The sentence for a refusal of typed words, in the design's words. */
export function recoveryWordsRefusalText(
  refusal: RecoveryCodeRefusal,
  t: (key: string, ...args: string[]) => string,
): string {
  switch (refusal.refusedAt) {
    case "character":
      return t("keykeeperRecoveryWordsCharacter");
    case "two-step code":
      return t("keykeeperRecoveryWordsTwoStepCode");
    case "word":
      return t("keykeeperRecoveryWordsNotAWord", String(refusal.position));
    case "count":
      return t("keykeeperRecoveryWordsCount", String(refusal.count));
  }
}

@Component({
  selector: "auth-keykeeper-recovery-code",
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
  ],
  template: `
    <form
      [formGroup]="form"
      [bitSubmit]="submit"
      data-testid="keykeeper-recovery-code"
      autocomplete="off"
    >
      <bit-form-field>
        <bit-label>{{ "emailAddress" | i18n }}</bit-label>
        <input
          bitInput
          type="email"
          formControlName="email"
          autocomplete="username"
          data-testid="keykeeper-recovery-code-email"
        />
      </bit-form-field>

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
          data-testid="keykeeper-recovery-code-words"
          [attr.aria-describedby]="wordsError() ? 'keykeeper-recovery-code-words-error' : null"
        ></textarea>
      </bit-form-field>
      @if (wordsError(); as text) {
        <p
          id="keykeeper-recovery-code-words-error"
          class="tw-mb-4 tw-mt-1 tw-text-sm tw-text-danger"
          role="alert"
          data-testid="keykeeper-recovery-code-words-error"
        >
          {{ text }}
        </p>
      }

      @if (error(); as text) {
        <bit-callout
          type="danger"
          [title]="null"
          class="tw-mb-4"
          data-testid="keykeeper-recovery-code-error"
        >
          {{ text }}
        </bit-callout>
      }

      <button
        type="submit"
        bitButton
        bitFormButton
        block
        buttonType="primary"
        data-testid="keykeeper-recovery-code-continue"
      >
        {{ "continue" | i18n }}
      </button>
    </form>
  `,
})
export class KeykeeperRecoveryCodeComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);
  private readonly loginStrategyService = inject(LoginStrategyServiceAbstraction);
  private readonly recovery = inject(KeykeeperRecoveryService);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ["", [Validators.required, Validators.email]],
    words: [""],
  });

  /** The device's own refusal of the typed words. */
  protected readonly wordsError = signal<string | null>(null);
  /** The server's refusal. */
  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
    const params = await firstValueFrom(this.route.queryParams);
    const fromLink = typeof params?.email === "string" ? params.email.trim() : "";
    const email = this.recovery.inProgress()?.email || fromLink;
    if (email) {
      this.form.controls.email.setValue(email);
    }
  }

  protected readonly submit = async (): Promise<void> => {
    this.wordsError.set(null);
    this.error.set(null);

    this.form.controls.email.markAsTouched();
    if (this.form.controls.email.invalid) {
      return;
    }
    const email = this.form.controls.email.value.trim();

    const reading = readRecoveryCode(this.form.controls.words.value);
    if (!("canonical" in reading)) {
      this.wordsError.set(
        recoveryWordsRefusalText(reading, (key, ...args) => this.i18nService.t(key, ...args)),
      );
      return;
    }

    try {
      const proof = await recoveryProof(reading.canonical);
      this.recovery.begin(email, "code");
      const result = await this.loginStrategyService.logIn(
        new KeykeeperRecoveryCodeLoginCredentials(email, proof),
      );
      await keykeeperRecoveryNext(result, { recovery: this.recovery, router: this.router });
    } catch (e) {
      this.error.set(keykeeperRecoveryErrorText(e));
    }
  };
}
