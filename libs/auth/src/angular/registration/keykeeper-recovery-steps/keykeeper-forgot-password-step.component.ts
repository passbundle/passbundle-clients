// Keykeeper: step A at personal sign-up, "If you forget your master password"
// (DESIGN.md, "Strict: no way back (D54)", "At personal sign-up, a step of its
// own"; docs/mockups/signup-strict-step.html).

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  OnInit,
  output,
  signal,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { startWith } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import {
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  FormFieldModule,
  LinkModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export const KeykeeperForgotPasswordChoice = Object.freeze({
  Keep: "keep",
  Strict: "strict",
} as const);
export type KeykeeperForgotPasswordChoice =
  (typeof KeykeeperForgotPasswordChoice)[keyof typeof KeykeeperForgotPasswordChoice];

@Component({
  selector: "auth-keykeeper-forgot-password-step",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    I18nPipe,
    ButtonModule,
    CalloutModule,
    CheckboxModule,
    FormFieldModule,
    LinkModule,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-forgot-password-step">
      <h1
        id="keykeeper-forgot-password-heading"
        bitTypography="h2"
        class="tw-mb-2 tw-text-fg-heading"
      >
        {{ "keykeeperSignUpRecoveryTitle" | i18n }}
      </h1>
      <p bitTypography="body1" class="tw-mb-6 tw-text-fg-body-subtle">
        {{ "keykeeperSignUpRecoveryLead" | i18n }}
      </p>

      <div
        role="radiogroup"
        aria-labelledby="keykeeper-forgot-password-heading"
        class="tw-grid tw-grid-cols-1 tw-gap-5 md:tw-grid-cols-2"
      >
        <!-- Keep a way back -->
        <div
          id="keykeeper-forgot-password_card_keep"
          data-testid="keykeeper-choice-keep"
          role="radio"
          tabindex="0"
          [attr.aria-checked]="choice() === Choice.Keep"
          [class]="keepCardClasses()"
          (click)="pick(Choice.Keep)"
          (keydown)="onCardKeydown($event, Choice.Keep)"
        >
          <div
            class="tw-flex tw-h-36 tw-items-center tw-justify-center tw-rounded-t-xl tw-bg-bg-brand-softer"
          >
            <svg width="230" height="120" viewBox="0 0 230 120" aria-hidden="true">
              <!-- vault -->
              <rect
                x="120"
                y="14"
                width="92"
                height="92"
                rx="14"
                fill="#fff"
                stroke="#9fbbe6"
                stroke-width="3"
              />
              <circle cx="166" cy="60" r="24" fill="#eaf1fc" stroke="#1f5fbf" stroke-width="3" />
              <circle cx="166" cy="60" r="6" fill="#1f5fbf" />
              <g stroke="#1f5fbf" stroke-width="3" stroke-linecap="round">
                <line x1="166" y1="36" x2="166" y2="44" />
                <line x1="166" y1="76" x2="166" y2="84" />
                <line x1="142" y1="60" x2="150" y2="60" />
                <line x1="182" y1="60" x2="190" y2="60" />
              </g>
              <!-- recovery code card -->
              <g transform="translate(16 30) rotate(-6)">
                <rect
                  width="84"
                  height="58"
                  rx="8"
                  fill="#fff"
                  stroke="#1f5fbf"
                  stroke-width="2.5"
                />
                <g fill="#9fbbe6">
                  <rect x="10" y="12" width="26" height="5" rx="2.5" />
                  <rect x="42" y="12" width="30" height="5" rx="2.5" />
                  <rect x="10" y="24" width="32" height="5" rx="2.5" />
                  <rect x="48" y="24" width="24" height="5" rx="2.5" />
                  <rect x="10" y="36" width="22" height="5" rx="2.5" />
                  <rect x="38" y="36" width="34" height="5" rx="2.5" />
                </g>
              </g>
              <!-- arrow from code to vault -->
              <path
                d="M98 66 C108 66 110 60 118 60"
                fill="none"
                stroke="#1f7a4d"
                stroke-width="3"
                stroke-linecap="round"
              />
              <path
                d="M112 54 L119 60 L112 66"
                fill="none"
                stroke="#1f7a4d"
                stroke-width="3"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </div>

          <span
            aria-hidden="true"
            class="tw-absolute tw-right-3.5 tw-top-3.5 tw-flex tw-size-6 tw-items-center tw-justify-center tw-rounded-full tw-border-2 tw-border-solid tw-bg-bg-primary"
            [class.tw-border-border-brand]="choice() === Choice.Keep"
            [class.tw-border-border-strong]="choice() !== Choice.Keep"
          >
            @if (choice() === Choice.Keep) {
              <span class="tw-size-3 tw-rounded-full tw-bg-bg-brand"></span>
            }
          </span>

          <div class="tw-px-5 tw-pb-1 tw-pt-4">
            <div class="tw-text-lg tw-font-bold tw-text-fg-heading">
              {{ "keykeeperSignUpKeepTitle" | i18n }}
            </div>
            <span
              class="tw-mt-1.5 tw-inline-block tw-rounded-full tw-bg-bg-brand-soft tw-px-2.5 tw-py-0.5 tw-text-xs tw-font-semibold tw-text-fg-brand-strong"
            >
              {{ "keykeeperSignUpKeepTag" | i18n }}
            </span>
          </div>

          <div
            class="tw-mx-5 tw-mt-3.5 tw-rounded-lg tw-bg-bg-secondary tw-p-3"
            data-testid="keykeeper-keep-path"
          >
            <div
              class="tw-mb-2 tw-text-xs tw-font-semibold tw-uppercase tw-tracking-wider tw-text-fg-body-subtle"
            >
              {{ "keykeeperSignUpForgotQuestion" | i18n }}
            </div>
            <div class="tw-flex tw-flex-wrap tw-items-center tw-gap-1.5 tw-text-xs">
              <span
                class="tw-inline-flex tw-items-center tw-gap-1.5 tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-base tw-bg-bg-primary tw-px-2 tw-py-1 tw-text-fg-body"
              >
                <svg class="tw-size-4" viewBox="0 0 16 16" aria-hidden="true">
                  <rect
                    x="1.5"
                    y="3"
                    width="13"
                    height="10"
                    rx="2"
                    fill="none"
                    stroke="#1f5fbf"
                    stroke-width="1.5"
                  />
                  <line x1="4" y1="7" x2="12" y2="7" stroke="#1f5fbf" stroke-width="1.5" />
                  <line x1="4" y1="10" x2="9" y2="10" stroke="#1f5fbf" stroke-width="1.5" />
                </svg>
                {{ "keykeeperSignUpPathRecoveryCode" | i18n }}
              </span>
              @if (sendsEmail()) {
                <span class="tw-text-fg-body-subtle" aria-hidden="true">+</span>
                <span
                  class="tw-inline-flex tw-items-center tw-gap-1.5 tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-base tw-bg-bg-primary tw-px-2 tw-py-1 tw-text-fg-body"
                >
                  <svg class="tw-size-4" viewBox="0 0 16 16" aria-hidden="true">
                    <rect
                      x="1.5"
                      y="3.5"
                      width="13"
                      height="9"
                      rx="1.5"
                      fill="none"
                      stroke="#1f5fbf"
                      stroke-width="1.5"
                    />
                    <path d="M2 4.5 L8 9 L14 4.5" fill="none" stroke="#1f5fbf" stroke-width="1.5" />
                  </svg>
                  {{ "keykeeperSignUpPathEmailedCode" | i18n }}
                </span>
              }
              <span class="tw-text-fg-body-subtle" aria-hidden="true">+</span>
              <span
                class="tw-inline-flex tw-items-center tw-gap-1.5 tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-base tw-bg-bg-primary tw-px-2 tw-py-1 tw-text-fg-body"
              >
                <svg class="tw-size-4" viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="8" cy="8" r="6.2" fill="none" stroke="#1f5fbf" stroke-width="1.5" />
                  <path
                    d="M8 4.5 V8 L10.5 9.5"
                    fill="none"
                    stroke="#1f5fbf"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  />
                </svg>
                {{ "keykeeperSignUpPathThreeDayWait" | i18n }}
              </span>
              <span class="tw-text-fg-body-subtle" aria-hidden="true">→</span>
              <span
                class="tw-inline-flex tw-items-center tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-success-soft tw-bg-bg-success-soft tw-px-2 tw-py-1 tw-font-semibold tw-text-fg-success-strong"
              >
                {{ "keykeeperSignUpPathBackIn" | i18n }}
              </span>
            </div>
          </div>

          <ul class="tw-mx-5 tw-mb-0 tw-mt-3 tw-list-none tw-space-y-2 tw-p-0">
            <li class="tw-flex tw-gap-2.5 tw-text-sm tw-text-fg-body">
              <svg class="tw-mt-0.5 tw-size-4 tw-shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                <circle cx="9" cy="9" r="8" fill="#e6f5ed" />
                <path
                  d="M5 9.3 L7.8 12 L13 6.5"
                  fill="none"
                  stroke="#1f7a4d"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>{{ "keykeeperSignUpKeepFact1" | i18n }}</span>
            </li>
            <li class="tw-flex tw-gap-2.5 tw-text-sm tw-text-fg-body">
              <svg class="tw-mt-0.5 tw-size-4 tw-shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                <circle cx="9" cy="9" r="8" fill="#e6f5ed" />
                <path
                  d="M5 9.3 L7.8 12 L13 6.5"
                  fill="none"
                  stroke="#1f7a4d"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>{{ "keykeeperSignUpKeepFact2" | i18n }}</span>
            </li>
            <li class="tw-flex tw-gap-2.5 tw-text-sm tw-text-fg-body">
              <svg class="tw-mt-0.5 tw-size-4 tw-shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                <circle cx="9" cy="9" r="8" fill="#e6f5ed" />
                <path
                  d="M5 9.3 L7.8 12 L13 6.5"
                  fill="none"
                  stroke="#1f7a4d"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>{{ "keykeeperSignUpKeepFact3" | i18n }}</span>
            </li>
          </ul>
        </div>

        <!-- Strict: no way back -->
        <div
          id="keykeeper-forgot-password_card_strict"
          data-testid="keykeeper-choice-strict"
          role="radio"
          tabindex="0"
          [attr.aria-checked]="choice() === Choice.Strict"
          [class]="strictCardClasses()"
          (click)="pick(Choice.Strict)"
          (keydown)="onCardKeydown($event, Choice.Strict)"
        >
          <div
            class="tw-flex tw-h-36 tw-items-center tw-justify-center tw-rounded-t-xl tw-bg-bg-danger-soft"
          >
            <svg width="230" height="120" viewBox="0 0 230 120" aria-hidden="true">
              <!-- vault, sealed -->
              <rect
                x="69"
                y="14"
                width="92"
                height="92"
                rx="14"
                fill="#fff"
                stroke="#e7a998"
                stroke-width="3"
              />
              <circle cx="115" cy="60" r="24" fill="#fcece7" stroke="#b3361d" stroke-width="3" />
              <circle cx="115" cy="60" r="6" fill="#b3361d" />
              <g stroke="#b3361d" stroke-width="3" stroke-linecap="round">
                <line x1="115" y1="36" x2="115" y2="44" />
                <line x1="115" y1="76" x2="115" y2="84" />
                <line x1="91" y1="60" x2="99" y2="60" />
                <line x1="131" y1="60" x2="139" y2="60" />
              </g>
              <!-- only key: password -->
              <g transform="translate(14 44)">
                <rect
                  width="44"
                  height="30"
                  rx="7"
                  fill="#fff"
                  stroke="#b3361d"
                  stroke-width="2.5"
                />
                <g fill="#b3361d">
                  <circle cx="11" cy="15" r="3" />
                  <circle cx="22" cy="15" r="3" />
                  <circle cx="33" cy="15" r="3" />
                </g>
              </g>
              <!-- crossed-out recovery code -->
              <g transform="translate(176 40)">
                <rect
                  width="42"
                  height="34"
                  rx="6"
                  fill="#fff"
                  stroke="#c9ced6"
                  stroke-width="2"
                  stroke-dasharray="4 3"
                />
                <line
                  x1="4"
                  y1="4"
                  x2="38"
                  y2="30"
                  stroke="#b3361d"
                  stroke-width="3"
                  stroke-linecap="round"
                />
                <line
                  x1="38"
                  y1="4"
                  x2="4"
                  y2="30"
                  stroke="#b3361d"
                  stroke-width="3"
                  stroke-linecap="round"
                />
              </g>
            </svg>
          </div>

          <span
            aria-hidden="true"
            class="tw-absolute tw-right-3.5 tw-top-3.5 tw-flex tw-size-6 tw-items-center tw-justify-center tw-rounded-full tw-border-2 tw-border-solid tw-bg-bg-primary"
            [class.tw-border-border-danger]="choice() === Choice.Strict"
            [class.tw-border-border-strong]="choice() !== Choice.Strict"
          >
            @if (choice() === Choice.Strict) {
              <span class="tw-size-3 tw-rounded-full tw-bg-bg-danger"></span>
            }
          </span>

          <div class="tw-px-5 tw-pb-1 tw-pt-4">
            <div class="tw-text-lg tw-font-bold tw-text-fg-heading">
              {{ "keykeeperSignUpStrictTitle" | i18n }}
            </div>
            <span
              class="tw-mt-1.5 tw-inline-block tw-rounded-full tw-bg-bg-danger-soft tw-px-2.5 tw-py-0.5 tw-text-xs tw-font-semibold tw-text-fg-danger-strong"
            >
              {{ "keykeeperSignUpStrictTag" | i18n }}
            </span>
          </div>

          <div
            class="tw-mx-5 tw-mt-3.5 tw-rounded-lg tw-bg-bg-secondary tw-p-3"
            data-testid="keykeeper-strict-path"
          >
            <div
              class="tw-mb-2 tw-text-xs tw-font-semibold tw-uppercase tw-tracking-wider tw-text-fg-body-subtle"
            >
              {{ "keykeeperSignUpForgotQuestion" | i18n }}
            </div>
            <div class="tw-flex tw-flex-wrap tw-items-center tw-gap-1.5 tw-text-xs">
              <span
                data-testid="keykeeper-strict-path-recovery-code"
                class="tw-inline-flex tw-items-center tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-base tw-bg-bg-primary tw-px-2 tw-py-1 tw-text-fg-body-subtle tw-line-through"
              >
                {{ "keykeeperSignUpPathRecoveryCode" | i18n }}
              </span>
              @if (sendsEmail()) {
                <span
                  data-testid="keykeeper-strict-path-emailed-code"
                  class="tw-inline-flex tw-items-center tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-base tw-bg-bg-primary tw-px-2 tw-py-1 tw-text-fg-body-subtle tw-line-through"
                >
                  {{ "keykeeperSignUpPathEmailedCode" | i18n }}
                </span>
              }
              <span class="tw-text-fg-body-subtle" aria-hidden="true">→</span>
              <span
                class="tw-inline-flex tw-items-center tw-whitespace-nowrap tw-rounded-md tw-border tw-border-solid tw-border-border-danger-soft tw-bg-bg-danger-soft tw-px-2 tw-py-1 tw-font-semibold tw-text-fg-danger-strong"
              >
                {{ "keykeeperSignUpPathVaultGone" | i18n }}
              </span>
            </div>
          </div>

          <ul class="tw-mx-5 tw-mb-0 tw-mt-3 tw-list-none tw-space-y-2 tw-p-0">
            <li class="tw-flex tw-gap-2.5 tw-text-sm tw-text-fg-body">
              <svg class="tw-mt-0.5 tw-size-4 tw-shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                <circle cx="9" cy="9" r="8" fill="#fdecea" />
                <path
                  d="M6 6 L12 12 M12 6 L6 12"
                  stroke="#b3361d"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
              <span>{{ "keykeeperSignUpStrictFact1" | i18n }}</span>
            </li>
            <li class="tw-flex tw-gap-2.5 tw-text-sm tw-text-fg-body">
              <svg class="tw-mt-0.5 tw-size-4 tw-shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                <circle cx="9" cy="9" r="8" fill="#fdecea" />
                <path
                  d="M6 6 L12 12 M12 6 L6 12"
                  stroke="#b3361d"
                  stroke-width="2"
                  stroke-linecap="round"
                />
              </svg>
              <span>{{ "keykeeperSignUpStrictFact2" | i18n }}</span>
            </li>
            <li class="tw-flex tw-gap-2.5 tw-text-sm tw-text-fg-body">
              <svg class="tw-mt-0.5 tw-size-4 tw-shrink-0" viewBox="0 0 18 18" aria-hidden="true">
                <circle cx="9" cy="9" r="8" fill="#eef1f5" />
                <path d="M9 5 V9.5" stroke="#5a6676" stroke-width="2" stroke-linecap="round" />
                <circle cx="9" cy="12.6" r="1.2" fill="#5a6676" />
              </svg>
              <span>{{ "keykeeperSignUpStrictFact3" | i18n }}</span>
            </li>
          </ul>
        </div>
      </div>

      @if (choice() === Choice.Strict) {
        <div class="tw-mt-5" data-testid="keykeeper-strict-warning">
          <bit-callout type="danger" [title]="'keykeeperSignUpStrictWarningTitle' | i18n">
            <p class="tw-mb-3">{{ "keykeeperSignUpStrictWarningBody" | i18n }}</p>
            <bit-form-control disableMargin>
              <input
                id="keykeeper-forgot-password_checkbox_strict-ack"
                data-testid="keykeeper-strict-ack"
                type="checkbox"
                bitCheckbox
                [formControl]="strictAckControl"
              />
              <bit-label>{{ "keykeeperSignUpStrictAck" | i18n }}</bit-label>
            </bit-form-control>
          </bit-callout>
        </div>
      }

      <div class="tw-mt-6 tw-flex tw-flex-wrap tw-items-center tw-justify-between tw-gap-4">
        <div class="tw-flex tw-flex-wrap tw-items-center tw-gap-4">
          <button
            id="keykeeper-forgot-password_button_back"
            data-testid="keykeeper-forgot-password-back"
            type="button"
            bitLink
            linkType="primary"
            [disabled]="submitting()"
            (click)="back.emit()"
          >
            {{ "keykeeperSignUpBack" | i18n }}
          </button>
          <span
            data-testid="keykeeper-forgot-password-hint"
            class="tw-text-sm tw-text-fg-body-subtle"
          >
            {{ hintKey() | i18n }}
          </span>
        </div>

        <button
          id="keykeeper-forgot-password_button_continue"
          data-testid="keykeeper-forgot-password-continue"
          type="button"
          bitButton
          [buttonType]="choice() === Choice.Strict ? 'danger' : 'primary'"
          [disabled]="continueDisabled() || submitting()"
          [loading]="submitting()"
          (click)="onContinue()"
        >
          {{ buttonKey() | i18n }}
        </button>
      </div>

      <p
        data-testid="keykeeper-forgot-password-footnote"
        class="tw-mb-0 tw-mt-5 tw-border-t tw-border-solid tw-border-border-base tw-pt-3.5 tw-text-xs tw-text-fg-body-subtle"
      >
        {{ "keykeeperSignUpChangeLater" | i18n }}
      </p>
    </div>
  `,
})
export class KeykeeperForgotPasswordStepComponent implements OnInit {
  readonly sendsEmail = input<boolean>(true);
  readonly submitting = input<boolean>(false);
  readonly initialChoice = input<KeykeeperForgotPasswordChoice | null>(null);

  readonly back = output<void>();
  readonly chooseKeep = output<void>();
  readonly pickedStrict = output<void>();
  readonly turnOnStrict = output<void>();

  protected readonly Choice = KeykeeperForgotPasswordChoice;
  protected readonly choice = signal<KeykeeperForgotPasswordChoice | null>(null);

  protected readonly strictAckControl = new FormControl<boolean>(false, { nonNullable: true });
  protected readonly strictAck = toSignal(
    this.strictAckControl.valueChanges.pipe(startWith(this.strictAckControl.value)),
    { initialValue: false },
  );

  private readonly baseCardClasses =
    "tw-relative tw-cursor-pointer tw-rounded-2xl tw-border-2 tw-border-solid tw-pb-5 tw-text-left tw-transition focus-visible:tw-outline-none focus-visible:tw-ring-2 focus-visible:tw-ring-border-focus";

  protected readonly keepCardClasses = computed(() => {
    const selected = this.choice();
    if (selected === KeykeeperForgotPasswordChoice.Keep) {
      return `${this.baseCardClasses} tw-border-border-brand tw-bg-bg-brand-softer`;
    }
    if (selected === KeykeeperForgotPasswordChoice.Strict) {
      return `${this.baseCardClasses} tw-border-border-base tw-bg-bg-primary tw-opacity-55`;
    }
    return `${this.baseCardClasses} tw-border-border-base tw-bg-bg-primary`;
  });

  protected readonly strictCardClasses = computed(() => {
    const selected = this.choice();
    if (selected === KeykeeperForgotPasswordChoice.Strict) {
      return `${this.baseCardClasses} tw-border-border-danger tw-bg-bg-danger-soft`;
    }
    if (selected === KeykeeperForgotPasswordChoice.Keep) {
      return `${this.baseCardClasses} tw-border-border-base tw-bg-bg-primary tw-opacity-55`;
    }
    return `${this.baseCardClasses} tw-border-border-base tw-bg-bg-primary`;
  });

  protected readonly hintKey = computed(() => {
    const selected = this.choice();
    if (selected == null) {
      return "keykeeperSignUpHintPickOne";
    }
    if (selected === KeykeeperForgotPasswordChoice.Keep) {
      return "keykeeperSignUpHintNextRecoveryCode";
    }
    return this.strictAck() ? "keykeeperSignUpHintNextStrict" : "keykeeperSignUpHintTickStrict";
  });

  protected readonly buttonKey = computed(() => {
    const selected = this.choice();
    if (selected == null) {
      return "keykeeperSignUpContinue";
    }
    if (selected === KeykeeperForgotPasswordChoice.Keep) {
      return "keykeeperSignUpContinueToRecoveryCode";
    }
    return "keykeeperSignUpTurnOnStrict";
  });

  protected readonly continueDisabled = computed(() => {
    const selected = this.choice();
    if (selected == null) {
      return true;
    }
    if (selected === KeykeeperForgotPasswordChoice.Keep) {
      return false;
    }
    return !this.strictAck();
  });

  ngOnInit(): void {
    const initial = this.initialChoice();
    if (initial != null) {
      this.choice.set(initial);
    }
    this.strictAckControl.setValue(false);
  }

  protected pick(next: KeykeeperForgotPasswordChoice): void {
    if (this.submitting()) {
      return;
    }
    // Unticked each time Strict is picked.
    if (next === KeykeeperForgotPasswordChoice.Strict && this.choice() !== next) {
      this.strictAckControl.setValue(false);
    } else if (next !== KeykeeperForgotPasswordChoice.Strict) {
      this.strictAckControl.setValue(false);
    }
    this.choice.set(next);
    if (next === KeykeeperForgotPasswordChoice.Strict) {
      this.pickedStrict.emit();
    }
  }

  protected onCardKeydown(event: KeyboardEvent, next: KeykeeperForgotPasswordChoice): void {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      this.pick(next);
    }
  }

  protected onContinue(): void {
    if (this.continueDisabled() || this.submitting()) {
      return;
    }
    if (this.choice() === KeykeeperForgotPasswordChoice.Keep) {
      this.chooseKeep.emit();
    } else if (this.choice() === KeykeeperForgotPasswordChoice.Strict && this.strictAck()) {
      this.turnOnStrict.emit();
    }
  }
}
