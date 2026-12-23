// Keykeeper: step B at personal sign-up, the 12-word recovery code sheet and
// two-word check before the account is made (DESIGN.md, "The recovery code
// (D47.1)"). The end of a recovery shows the same sheet and check for a new
// code that wraps the user key it opened (`userKey`), not a new one ("Using
// it", step 8).

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { FormBuilder, FormControl, ReactiveFormsModule } from "@angular/forms";
import { startWith } from "rxjs";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import {
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  FormFieldModule,
  IconModule,
  InputModule,
  LinkModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { PasswordInputResult } from "../../input-password/password-input-result";
import { KeykeeperRegistrationRecoveryCode } from "../registration-finish/registration-finish.service";

import {
  formatRecoverySheetDate,
  KeykeeperNewRecoveryCode,
  KeykeeperRecoveryStepsService,
  pickRecoveryCheckPositions,
  PreparedRecoveryCode,
  RecoveryCodeSheet,
  RecoveryCodeSheetPrint,
} from "./keykeeper-recovery-steps.service";

const RecoveryCodeStepPhase = Object.freeze({
  Making: "making",
  MakeFailed: "make-failed",
  Sheet: "sheet",
  Check: "check",
} as const);
type RecoveryCodeStepPhase = (typeof RecoveryCodeStepPhase)[keyof typeof RecoveryCodeStepPhase];

@Component({
  selector: "auth-keykeeper-recovery-code-step",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    I18nPipe,
    ButtonModule,
    CalloutModule,
    CheckboxModule,
    FormFieldModule,
    IconModule,
    InputModule,
    LinkModule,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-recovery-code-step">
      @switch (phase()) {
        @case (Phase.Making) {
          <div
            class="tw-flex tw-items-center tw-justify-center tw-py-8"
            data-testid="keykeeper-recovery-code-loading"
          >
            <bit-icon
              name="bwi-spinner"
              class="bwi-spin bwi-2x"
              [ariaLabel]="'loading' | i18n"
            ></bit-icon>
          </div>
        }

        @case (Phase.MakeFailed) {
          <bit-callout
            type="danger"
            [title]="null"
            data-testid="keykeeper-recovery-code-make-error"
          >
            {{ "keykeeperRecoveryCodeMakeFailed" | i18n }}
          </bit-callout>

          <div class="tw-mt-4 tw-flex tw-flex-wrap tw-items-center tw-justify-between tw-gap-4">
            <button
              id="keykeeper-recovery-code_button_error-back"
              data-testid="keykeeper-recovery-code-back"
              type="button"
              bitLink
              linkType="primary"
              (click)="back.emit()"
            >
              {{ "keykeeperSignUpBack" | i18n }}
            </button>
            <button
              id="keykeeper-recovery-code_button_try-again"
              data-testid="keykeeper-recovery-code-try-again"
              type="button"
              bitButton
              buttonType="primary"
              (click)="tryMakeAgain()"
            >
              {{ "keykeeperRecoveryCodeTryAgain" | i18n }}
            </button>
          </div>
        }

        @case (Phase.Sheet) {
          @if (prepared(); as sheet) {
            <h1 bitTypography="h2" class="tw-mb-4 tw-text-fg-heading">
              {{ "keykeeperRecoveryCodeSheetTitle" | i18n }}
            </h1>

            @if (wrongWord()) {
              <div class="tw-mb-4" data-testid="keykeeper-recovery-code-wrong-word">
                <bit-callout type="danger" [title]="null">
                  {{ "keykeeperRecoveryCodeWrongWord" | i18n }}
                </bit-callout>
              </div>
            }

            <div
              data-testid="keykeeper-recovery-code-sheet"
              class="tw-rounded-xl tw-border tw-border-solid tw-border-border-strong tw-bg-bg-secondary tw-p-5"
            >
              <div
                class="tw-grid tw-grid-cols-2 tw-gap-x-6 tw-gap-y-2"
                data-testid="keykeeper-recovery-code-words"
              >
                <ol
                  class="tw-m-0 tw-list-none tw-space-y-2 tw-p-0"
                  data-testid="keykeeper-recovery-code-col-1"
                >
                  @for (word of leftColumnWords(); track $index) {
                    <li
                      data-testid="keykeeper-recovery-code-word"
                      class="tw-font-mono tw-text-lg tw-font-semibold tw-text-fg-heading"
                    >
                      <span class="tw-inline-block tw-w-8 tw-font-normal tw-text-fg-body-subtle"
                        >{{ $index + 1 }}.</span
                      >{{ word }}
                    </li>
                  }
                </ol>
                <ol
                  start="7"
                  class="tw-m-0 tw-list-none tw-space-y-2 tw-p-0"
                  data-testid="keykeeper-recovery-code-col-2"
                >
                  @for (word of rightColumnWords(); track $index) {
                    <li
                      data-testid="keykeeper-recovery-code-word"
                      class="tw-font-mono tw-text-lg tw-font-semibold tw-text-fg-heading"
                    >
                      <span class="tw-inline-block tw-w-8 tw-font-normal tw-text-fg-body-subtle"
                        >{{ $index + 7 }}.</span
                      >{{ word }}
                    </li>
                  }
                </ol>
              </div>

              <dl
                class="tw-mb-0 tw-mt-5 tw-grid tw-grid-cols-1 tw-gap-2 tw-border-t tw-border-solid tw-border-border-base tw-pt-4 tw-text-sm sm:tw-grid-cols-3"
              >
                <div>
                  <dt class="tw-font-semibold tw-text-fg-body-subtle">
                    {{ "keykeeperRecoveryCodeAccountLabel" | i18n }}
                  </dt>
                  <dd
                    class="tw-m-0 tw-break-all tw-text-fg-body"
                    data-testid="keykeeper-recovery-code-email"
                  >
                    {{ email() }}
                  </dd>
                </div>
                @if (sheet.serverAddress) {
                  <div>
                    <dt class="tw-font-semibold tw-text-fg-body-subtle">
                      {{ "keykeeperRecoveryCodeServerLabel" | i18n }}
                    </dt>
                    <dd
                      class="tw-m-0 tw-break-all tw-text-fg-body"
                      data-testid="keykeeper-recovery-code-server"
                    >
                      {{ sheet.serverAddress }}
                    </dd>
                  </div>
                }
                <div>
                  <dt class="tw-font-semibold tw-text-fg-body-subtle">
                    {{ "keykeeperRecoveryCodeDateLabel" | i18n }}
                  </dt>
                  <dd class="tw-m-0 tw-text-fg-body" data-testid="keykeeper-recovery-code-date">
                    {{ dateText() }}
                  </dd>
                </div>
              </dl>

              <p
                data-testid="keykeeper-recovery-code-sheet-lines"
                class="tw-mb-0 tw-mt-4 tw-text-sm tw-text-fg-body"
              >
                {{ sheetBodyKey() | i18n }}
              </p>
            </div>

            <div class="tw-mt-4 tw-flex tw-flex-wrap tw-gap-2">
              <button
                id="keykeeper-recovery-code_button_save-pdf"
                data-testid="keykeeper-recovery-code-save-pdf"
                type="button"
                bitButton
                buttonType="secondary"
                (click)="printSheet()"
              >
                {{ "keykeeperRecoveryCodeSaveAsPdf" | i18n }}
              </button>
              <button
                id="keykeeper-recovery-code_button_print"
                data-testid="keykeeper-recovery-code-print"
                type="button"
                bitButton
                buttonType="secondary"
                (click)="printSheet()"
              >
                {{ "keykeeperRecoveryCodePrint" | i18n }}
              </button>
              <button
                id="keykeeper-recovery-code_button_copy"
                data-testid="keykeeper-recovery-code-copy"
                type="button"
                bitButton
                buttonType="secondary"
                (click)="copyCode()"
              >
                {{ "keykeeperRecoveryCodeCopy" | i18n }}
              </button>
              @if (copiedNote()) {
                <span
                  class="tw-self-center tw-text-sm tw-text-fg-body"
                  role="status"
                  data-testid="keykeeper-recovery-code-copied-note"
                >
                  {{ "keykeeperRecoveryCodeCopiedClearIt" | i18n }}
                </span>
              }
            </div>

            <div class="tw-mt-5">
              <bit-form-control disableMargin>
                <input
                  id="keykeeper-recovery-code_checkbox_saved"
                  data-testid="keykeeper-recovery-code-saved"
                  type="checkbox"
                  bitCheckbox
                  [formControl]="savedControl"
                />
                <bit-label>{{ "keykeeperRecoveryCodeSavedAck" | i18n }}</bit-label>
              </bit-form-control>
            </div>

            <div class="tw-mt-6 tw-flex tw-flex-wrap tw-items-center tw-justify-between tw-gap-4">
              <button
                id="keykeeper-recovery-code_button_back"
                data-testid="keykeeper-recovery-code-back"
                type="button"
                bitLink
                linkType="primary"
                [disabled]="submitting()"
                (click)="goBack()"
              >
                {{ "keykeeperSignUpBack" | i18n }}
              </button>

              <button
                id="keykeeper-recovery-code_button_continue"
                data-testid="keykeeper-recovery-code-continue"
                type="button"
                bitButton
                buttonType="primary"
                [disabled]="!saved() || submitting()"
                (click)="startWordCheck()"
              >
                {{ "keykeeperSignUpContinue" | i18n }}
              </button>
            </div>
          }
        }

        @case (Phase.Check) {
          @if (checkPositions(); as positions) {
            <h1
              bitTypography="h2"
              class="tw-mb-4 tw-text-fg-heading"
              data-testid="keykeeper-recovery-code-check-prompt"
            >
              {{ checkPromptText() }}
            </h1>

            <form [formGroup]="checkForm" (ngSubmit)="submitWordCheck()">
              <bit-form-field>
                <bit-label>{{ firstWordLabel() }}</bit-label>
                <input
                  id="keykeeper-recovery-code_input_first-word"
                  data-testid="keykeeper-recovery-code-first-word"
                  bitInput
                  type="text"
                  formControlName="firstWord"
                  autocomplete="off"
                  autocapitalize="off"
                  [spellcheck]="false"
                />
              </bit-form-field>

              <bit-form-field>
                <bit-label>{{ secondWordLabel() }}</bit-label>
                <input
                  id="keykeeper-recovery-code_input_second-word"
                  data-testid="keykeeper-recovery-code-second-word"
                  bitInput
                  type="text"
                  formControlName="secondWord"
                  autocomplete="off"
                  autocapitalize="off"
                  [spellcheck]="false"
                />
              </bit-form-field>

              <div class="tw-mt-6 tw-flex tw-flex-wrap tw-items-center tw-justify-between tw-gap-4">
                <button
                  id="keykeeper-recovery-code_button_check-back"
                  data-testid="keykeeper-recovery-code-back"
                  type="button"
                  bitLink
                  linkType="primary"
                  [disabled]="submitting()"
                  (click)="goBack()"
                >
                  {{ "keykeeperSignUpBack" | i18n }}
                </button>

                <button
                  id="keykeeper-recovery-code_button_check-continue"
                  data-testid="keykeeper-recovery-code-check-continue"
                  type="submit"
                  bitButton
                  buttonType="primary"
                  [disabled]="submitting()"
                  [loading]="submitting()"
                >
                  {{ "keykeeperSignUpContinue" | i18n }}
                </button>
              </div>
            </form>
          }
        }
      }
    </div>
  `,
})
export class KeykeeperRecoveryCodeStepComponent implements OnInit, OnDestroy {
  private readonly recoveryStepsService = inject(KeykeeperRecoveryStepsService);
  private readonly i18nService = inject(I18nService);
  private readonly toastService = inject(ToastService, { optional: true });
  private readonly formBuilder = inject(FormBuilder);

  readonly email = input.required<string>();
  /** Sign-up's master password, which the new account's user key is made under. */
  readonly passwordInputResult = input<PasswordInputResult | null>(null);
  /** The user key a recovery opened: the code wraps it, and no new one is made. */
  readonly userKey = input<UserKey | null>(null);
  readonly sendsEmail = input<boolean>(true);
  readonly submitting = input<boolean>(false);

  readonly back = output<void>();
  /** Sign-up's code, checked: with the new user key under the master key. */
  readonly verified = output<KeykeeperRegistrationRecoveryCode>();
  /** A code for the given `userKey`, checked. */
  readonly verifiedNewCode = output<KeykeeperNewRecoveryCode>();

  protected readonly Phase = RecoveryCodeStepPhase;
  protected readonly phase = signal<RecoveryCodeStepPhase>(RecoveryCodeStepPhase.Making);
  protected readonly prepared = signal<RecoveryCodeSheet | PreparedRecoveryCode | null>(null);
  protected readonly wrongWord = signal<boolean>(false);
  protected readonly checkPositions = signal<[number, number] | null>(null);

  protected readonly savedControl = new FormControl<boolean>(false, { nonNullable: true });
  protected readonly saved = toSignal(
    this.savedControl.valueChanges.pipe(startWith(this.savedControl.value)),
    { initialValue: false },
  );
  /** In the web vault, after Copy: the clipboard's clear can't be promised there. */
  protected readonly copiedNote = signal<boolean>(false);

  constructor() {
    // Ticking "I saved my recovery code" is the person's next action after
    // Copy: the web vault clears the clipboard then.
    this.savedControl.valueChanges.pipe(takeUntilDestroyed()).subscribe((saved) => {
      if (saved) {
        this.clearCopy();
      }
    });
  }

  protected readonly checkForm = this.formBuilder.nonNullable.group({
    firstWord: [""],
    secondWord: [""],
  });

  protected readonly leftColumnWords = computed(() => this.prepared()?.words.slice(0, 6) ?? []);
  protected readonly rightColumnWords = computed(() => this.prepared()?.words.slice(6, 12) ?? []);
  protected readonly dateText = computed(() => {
    const sheet = this.prepared();
    return sheet ? formatRecoverySheetDate(sheet.madeAt) : "";
  });
  protected readonly sheetBodyKey = computed(() =>
    this.sendsEmail()
      ? "keykeeperRecoveryCodeSheetBodyWithEmail"
      : "keykeeperRecoveryCodeSheetBodyNoEmail",
  );

  protected readonly checkPromptText = computed(() => {
    const positions = this.checkPositions();
    if (positions == null) {
      return "";
    }
    return this.i18nService.t(
      "keykeeperRecoveryCodeCheckPrompt",
      String(positions[0]),
      String(positions[1]),
    );
  });

  protected readonly firstWordLabel = computed(() => {
    const positions = this.checkPositions();
    return positions
      ? this.i18nService.t("keykeeperRecoveryCodeWordLabel", String(positions[0]))
      : "";
  });

  protected readonly secondWordLabel = computed(() => {
    const positions = this.checkPositions();
    return positions
      ? this.i18nService.t("keykeeperRecoveryCodeWordLabel", String(positions[1]))
      : "";
  });

  async ngOnInit(): Promise<void> {
    // Sign-up's Back and forth keeps the code it made; a recovery's page keeps its own.
    const existing = this.userKey() == null ? this.recoveryStepsService.getPreparedCode() : null;
    if (existing != null) {
      this.prepared.set(existing);
      this.phase.set(RecoveryCodeStepPhase.Sheet);
      return;
    }
    await this.makeCode();
  }

  protected async tryMakeAgain(): Promise<void> {
    await this.makeCode();
  }

  private async makeCode(): Promise<void> {
    this.phase.set(RecoveryCodeStepPhase.Making);
    this.wrongWord.set(false);
    this.savedControl.setValue(false);
    try {
      const opened = this.userKey();
      const password = this.passwordInputResult();
      let made: RecoveryCodeSheet | PreparedRecoveryCode;
      if (opened != null) {
        made = await this.recoveryStepsService.prepareRecoveryCodeFor(opened);
      } else if (password != null) {
        made = await this.recoveryStepsService.prepareRecoveryCode(password);
      } else {
        throw new Error("Master password details are incomplete.");
      }
      this.prepared.set(made);
      this.phase.set(RecoveryCodeStepPhase.Sheet);
    } catch {
      this.prepared.set(null);
      this.phase.set(RecoveryCodeStepPhase.MakeFailed);
    }
  }

  /**
   * Copy. Where the clipboard clears itself after 60 seconds, a toast says
   * it's copied; in the web vault, where only the person's next action here
   * can clear it, and that isn't certain, the page says to clear it.
   */
  protected copyCode(): void {
    const sheet = this.prepared();
    if (sheet == null) {
      return;
    }
    this.recoveryStepsService.copyRecoveryCode(sheet.code);
    if (this.recoveryStepsService.copyClearsOnNextAction()) {
      this.copiedNote.set(true);
      return;
    }
    this.toastService?.showToast({
      variant: "success",
      title: "",
      message: this.i18nService.t("keykeeperRecoveryCodeCopied"),
    });
  }

  /** The web vault's clear of a copied code, from the person's next action. */
  private clearCopy(): void {
    this.recoveryStepsService.clearCopiedCode();
  }

  protected goBack(): void {
    this.clearCopy();
    this.back.emit();
  }

  ngOnDestroy(): void {
    // Closing the dialog or leaving the page: the last chance to clear it.
    this.clearCopy();
  }

  protected printSheet(): void {
    const sheet = this.prepared();
    if (sheet == null) {
      return;
    }
    const printData: RecoveryCodeSheetPrint = {
      title: this.i18nService.t("keykeeperRecoveryCodeSheetTitle"),
      words: sheet.words,
      accountLabel: this.i18nService.t("keykeeperRecoveryCodeAccountLabel"),
      email: this.email(),
      serverLabel: this.i18nService.t("keykeeperRecoveryCodeServerLabel"),
      serverAddress: sheet.serverAddress,
      dateLabel: this.i18nService.t("keykeeperRecoveryCodeDateLabel"),
      dateText: this.dateText(),
      body: this.i18nService.t(this.sheetBodyKey()),
    };
    this.recoveryStepsService.printRecoverySheet(printData);
  }

  protected startWordCheck(): void {
    this.clearCopy();
    if (!this.saved() || this.submitting() || this.prepared() == null) {
      return;
    }
    this.wrongWord.set(false);
    this.checkPositions.set(pickRecoveryCheckPositions(this.checkPositions()));
    this.checkForm.reset({ firstWord: "", secondWord: "" });
    this.phase.set(RecoveryCodeStepPhase.Check);
  }

  protected submitWordCheck(): void {
    this.clearCopy();
    if (this.submitting()) {
      return;
    }
    const sheet = this.prepared();
    const positions = this.checkPositions();
    if (sheet == null || positions == null) {
      return;
    }
    const { firstWord, secondWord } = this.checkForm.getRawValue();
    if (!this.recoveryStepsService.verifyWords(sheet.words, positions, firstWord, secondWord)) {
      this.wrongWord.set(true);
      this.phase.set(RecoveryCodeStepPhase.Sheet);
      return;
    }
    const made: KeykeeperNewRecoveryCode = {
      userKey: sheet.userKey,
      proofHash: sheet.proofHash,
      wrap: sheet.wrap,
    };
    if (this.userKey() != null) {
      this.verifiedNewCode.emit(made);
      return;
    }
    if ("encryptedUserKey" in sheet) {
      this.verified.emit({ ...made, encryptedUserKey: sheet.encryptedUserKey });
    }
  }
}
