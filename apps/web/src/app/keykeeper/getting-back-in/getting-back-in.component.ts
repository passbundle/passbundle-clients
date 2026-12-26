// Keykeeper: Settings, Security, "Getting back in" in the web vault
// (DESIGN.md, "The recovery code (D47.1)", "In Settings"; "Waits";
// "Strict: no way back (D54)", "In Settings", "Turning it on", "Turning it off",
// "Businesses"). First part only (without helpers).

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { keykeeperAnswerRecoveredNotMe } from "@bitwarden/angular/auth/keykeeper/recovery-notices/recovered-not-me";
import { KeykeeperRecoveryPromptDialogComponent } from "@bitwarden/angular/auth/keykeeper/recovery-notices/recovery-prompt-dialog.component";
import {
  KeykeeperWayBackService,
  WAY_BACK_REMINDER,
  WayBack,
} from "@bitwarden/angular/auth/keykeeper/way-back/way-back.service";
import {
  UserVerificationDialogComponent,
  UserVerificationDialogOptions,
} from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import {
  keykeeperNewSheetSentence,
  keykeeperWithNewSheetSentence,
} from "@bitwarden/common/auth/keykeeper/new-sheet";
import {
  keykeeperAfterCancelWords,
  KeykeeperEndedNoticeAction,
  KeykeeperEndedRecoveryRequest,
  keykeeperEndedRecoveryWords,
  KeykeeperWaitingRecoveryList,
  KeykeeperWaitingRecoveryRequest,
  keykeeperWaitingRecoveryWords,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { ServerSideVerification } from "@bitwarden/common/auth/types/verification";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import {
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  DialogService,
  FormFieldModule,
  IconModule,
  InputModule,
  LinkModule,
  SectionComponent,
  SectionHeaderComponent,
  SwitchComponent,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { KeyService } from "@bitwarden/key-management";
import { KeyRotationDialogComponent } from "@bitwarden/key-management-ui";
import { I18nPipe } from "@bitwarden/ui-common";

import { EmergencyAccessService } from "../../auth/emergency-access";
import { EmergencyAccessStatusType } from "../../auth/emergency-access/enums/emergency-access-status-type";
import { EmergencyAccessType } from "../../auth/emergency-access/enums/emergency-access-type";
import { KeykeeperTwoStepDetourComponent } from "../two-step-setup/two-step-detour";

import {
  formatRecoveryCodeDate,
  formatTurningOffSentence,
  formatWaitDuration,
  formatWaitAtLeast,
  formatWaitLowering,
  KEYKEEPER_WAIT_OPTIONS,
  KeykeeperGettingBackInService,
  KeykeeperRecoverySettings,
  keykeeperSettingsErrorMessage,
  KeykeeperStrictPolicy,
} from "./getting-back-in.service";
import { KeykeeperMakeRecoveryCodeDialogComponent } from "./make-recovery-code-dialog.component";
import { KeykeeperTurnOffRecoveryCodeDialogComponent } from "./turn-off-recovery-code-dialog.component";
import { KeykeeperTurnOnStrictDialogComponent } from "./turn-on-strict-dialog.component";

const CONFIRMED_EMERGENCY_STATUSES = new Set<EmergencyAccessStatusType>([
  EmergencyAccessStatusType.Confirmed,
  EmergencyAccessStatusType.RecoveryInitiated,
  EmergencyAccessStatusType.RecoveryApproved,
]);

@Component({
  selector: "app-keykeeper-getting-back-in",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
    CheckboxModule,
    FormFieldModule,
    I18nPipe,
    IconModule,
    InputModule,
    KeykeeperTwoStepDetourComponent,
    LinkModule,
    ReactiveFormsModule,
    SectionComponent,
    SectionHeaderComponent,
    SwitchComponent,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-getting-back-in">
      <!-- Back to a new organization's form, for someone who left it to make a recovery code. -->
      <app-keykeeper-two-step-detour [recoveryCode]="true" />
      @if (loading()) {
        <div
          class="tw-flex tw-items-center tw-justify-center tw-py-8"
          data-testid="getting-back-in-loading"
        >
          <bit-icon
            name="bwi-spinner"
            class="bwi-spin bwi-2x"
            [ariaLabel]="'loading' | i18n"
          ></bit-icon>
        </div>
      } @else if (loadError(); as unprovenSentence) {
        <bit-callout type="warning" [title]="null" data-testid="getting-back-in-unproven">
          {{ unprovenSentence }}
        </bit-callout>
      } @else if (settings(); as s) {
        @if (error(); as refusal) {
          <bit-callout type="danger" [title]="null" data-testid="getting-back-in-error">
            {{ refusal }}
          </bit-callout>
        }

        <!-- 1. The recovery code -->
        <bit-section data-testid="getting-back-in-code-section">
          <bit-section-header>
            <h2 bitTypography="h2">{{ "keykeeperGettingBackInRecoveryCodeTitle" | i18n }}</h2>
          </bit-section-header>

          @if (s.strict.on) {
            <p bitTypography="body1" data-testid="getting-back-in-strict-no-code">
              {{ "keykeeperGettingBackInStrictNoCode" | i18n }}
            </p>
          } @else if (s.code != null) {
            <p bitTypography="body1" data-testid="getting-back-in-code-made-on">
              {{ codeMadeOnSentence() }}
            </p>
            <div class="tw-flex tw-flex-wrap tw-gap-2">
              <button
                id="getting-back-in_button_make-new-code"
                data-testid="getting-back-in-make-new-code"
                bitButton
                type="button"
                buttonType="primary"
                [disabled]="busy()"
                (click)="makeRecoveryCode(true)"
              >
                {{ "keykeeperGettingBackInMakeNewCode" | i18n }}
              </button>
              <button
                id="getting-back-in_button_turn-off-code"
                data-testid="getting-back-in-turn-off-code"
                bitButton
                type="button"
                buttonType="secondary"
                [disabled]="busy()"
                (click)="turnOffRecoveryCode()"
              >
                {{ "keykeeperGettingBackInTurnOffCode" | i18n }}
              </button>
            </div>
          } @else {
            <p bitTypography="body1" data-testid="getting-back-in-no-code">
              {{ "keykeeperGettingBackInNoCode" | i18n }}
            </p>
            <div class="tw-flex tw-flex-wrap tw-gap-2">
              <button
                id="getting-back-in_button_make-code"
                data-testid="getting-back-in-make-code"
                bitButton
                type="button"
                buttonType="primary"
                [disabled]="busy()"
                (click)="makeRecoveryCode(false)"
              >
                {{ "keykeeperGettingBackInMakeCode" | i18n }}
              </button>
            </div>
          }
        </bit-section>

        <!-- 2. The waits -->
        <bit-section data-testid="getting-back-in-waits-section">
          <bit-section-header>
            <h2 bitTypography="h2">{{ "keykeeperGettingBackInWaitsTitle" | i18n }}</h2>
          </bit-section-header>

          <div class="tw-max-w-md">
            <bit-form-field>
              <bit-label>{{ "keykeeperGettingBackInCodeWaitLabel" | i18n }}</bit-label>
              <select
                id="getting-back-in_select_code-wait"
                data-testid="getting-back-in-code-wait"
                bitInput
                [formControl]="codeWaitControl"
                (change)="onCodeWaitChange()"
              >
                @for (hours of codeWaitOptions(); track hours) {
                  <option [value]="String(hours)">{{ waitOptionLabel(hours) }}</option>
                }
              </select>
              @if (codeWaitLoweringText(); as lowering) {
                <bit-hint data-testid="getting-back-in-code-wait-lowering">{{ lowering }}</bit-hint>
              }
            </bit-form-field>

            @if (s.sendsEmail) {
              <bit-form-field>
                <bit-label>{{ "keykeeperGettingBackInSecondStepWaitLabel" | i18n }}</bit-label>
                <select
                  id="getting-back-in_select_second-step-wait"
                  data-testid="getting-back-in-second-step-wait"
                  bitInput
                  [formControl]="secondStepWaitControl"
                  (change)="onSecondStepWaitChange()"
                >
                  @for (hours of secondStepWaitOptions(); track hours) {
                    <option [value]="String(hours)">{{ waitOptionLabel(hours) }}</option>
                  }
                </select>
                @if (secondStepWaitLoweringText(); as lowering) {
                  <bit-hint data-testid="getting-back-in-second-step-wait-lowering">{{
                    lowering
                  }}</bit-hint>
                }
                @if (secondStepWaitAtLeastText(); as atLeast) {
                  <bit-hint data-testid="getting-back-in-second-step-wait-at-least">{{
                    atLeast
                  }}</bit-hint>
                }
              </bit-form-field>
            } @else {
              <p
                bitTypography="body2"
                class="tw-mb-4 tw-text-fg-body-subtle"
                data-testid="getting-back-in-no-email"
              >
                {{ "keykeeperGettingBackInNoEmail" | i18n }}
              </p>
            }
          </div>

          <p
            bitTypography="body2"
            class="tw-mb-0 tw-text-fg-body-subtle"
            data-testid="getting-back-in-waits-rule"
          >
            {{ "keykeeperGettingBackInWaitsRule" | i18n }}
          </p>
        </bit-section>

        <!-- 3. Strict -->
        <bit-section
          [disableMargin]="waitingList() == null"
          data-testid="getting-back-in-strict-section"
        >
          <bit-form-control>
            <bit-switch
              id="getting-back-in_switch_strict"
              data-testid="getting-back-in-strict-switch"
              [formControl]="strictControl"
            ></bit-switch>
            <bit-label>{{ "keykeeperSignUpStrictTitle" | i18n }}</bit-label>
            <bit-hint data-testid="getting-back-in-strict-desc">
              {{ "keykeeperGettingBackInStrictDesc" | i18n }}
            </bit-hint>
          </bit-form-control>

          @if (hasLegacyTakeoverContact()) {
            <p
              bitTypography="body2"
              class="tw-mb-2 tw-text-fg-body-subtle"
              data-testid="getting-back-in-legacy-contact-note"
            >
              {{ "keykeeperGettingBackInStrictLegacyContact" | i18n }}
            </p>
          }

          @if (orgRecoverySentence(); as orgRecovery) {
            <p
              bitTypography="body2"
              class="tw-mb-2 tw-text-fg-body-subtle"
              data-testid="getting-back-in-org-recovery-note"
            >
              {{ orgRecovery }}
            </p>
          }

          @if (policySentence(); as policyNote) {
            <p
              bitTypography="body2"
              class="tw-mb-2 tw-text-fg-body"
              data-testid="getting-back-in-strict-policy"
            >
              {{ policyNote }}
            </p>
          }

          @if (s.strict.turningOff; as turningOff) {
            <div
              class="tw-mt-3 tw-flex tw-flex-wrap tw-items-center tw-gap-3"
              data-testid="getting-back-in-strict-turning-off"
            >
              <span bitTypography="body2">{{ strictTurningOffSentence() }}</span>
              @if (turningOff.mayCancel) {
                <button
                  id="getting-back-in_button_cancel-strict-off"
                  data-testid="getting-back-in-cancel-strict-off"
                  bitButton
                  type="button"
                  buttonType="secondary"
                  size="small"
                  [disabled]="busy()"
                  (click)="cancelTurnOff(turningOff.id)"
                >
                  {{ "keykeeperGettingBackInCancel" | i18n }}
                </button>
              } @else {
                <span
                  bitTypography="body2"
                  class="tw-text-fg-body-subtle"
                  data-testid="getting-back-in-strict-cannot-cancel"
                >
                  {{ "keykeeperGettingBackInPolicyCannotCancel" | i18n }}
                </span>
              }
            </div>
          }

          @if (s.strict.on) {
            <div
              class="tw-mt-4 tw-rounded-lg tw-border tw-border-solid tw-border-border-base tw-p-4"
              data-testid="getting-back-in-passkey-only-section"
            >
              <bit-form-control disableMargin>
                <input
                  id="getting-back-in_checkbox_passkey-only"
                  data-testid="getting-back-in-passkey-only"
                  type="checkbox"
                  bitCheckbox
                  [formControl]="passkeyOnlyControl"
                  (change)="onPasskeyOnlyToggle()"
                />
                <bit-label>{{ "keykeeperSecondStepPasskeyOnlyLabel" | i18n }}</bit-label>
                <bit-hint data-testid="getting-back-in-passkey-only-hint">
                  {{ "keykeeperSecondStepPasskeyOnlyHint" | i18n }}
                </bit-hint>
              </bit-form-control>

              @if (s.strict.passkeyOnlyTurningOff; as passkeyTurningOff) {
                <div
                  class="tw-mt-3 tw-flex tw-flex-wrap tw-items-center tw-gap-3"
                  data-testid="getting-back-in-passkey-only-turning-off"
                >
                  <span bitTypography="body2">{{ passkeyOnlyTurningOffSentence() }}</span>
                  @if (passkeyTurningOff.mayCancel) {
                    <button
                      id="getting-back-in_button_cancel-passkey-only-off"
                      data-testid="getting-back-in-cancel-passkey-only-off"
                      bitButton
                      type="button"
                      buttonType="secondary"
                      size="small"
                      [disabled]="busy()"
                      (click)="cancelTurnOff(passkeyTurningOff.id)"
                    >
                      {{ "keykeeperGettingBackInCancel" | i18n }}
                    </button>
                  } @else {
                    <span
                      bitTypography="body2"
                      class="tw-text-fg-body-subtle"
                      data-testid="getting-back-in-passkey-only-cannot-cancel"
                    >
                      {{ "keykeeperGettingBackInPolicyCannotCancel" | i18n }}
                    </span>
                  }
                </div>
              }
            </div>
          }
        </bit-section>

        @if (waitingList(); as w) {
          <!-- 4. Waiting now -->
          <bit-section data-testid="getting-back-in-waiting-section">
            <bit-section-header>
              <h2 bitTypography="h2">{{ "keykeeperGettingBackInWaitingNowTitle" | i18n }}</h2>
            </bit-section-header>

            @if (waitingEntries().length === 0) {
              <p bitTypography="body1" data-testid="getting-back-in-waiting-empty">
                {{ "keykeeperGettingBackInWaitingNowEmpty" | i18n }}
              </p>
            } @else {
              <div class="tw-flex tw-flex-col tw-gap-3">
                @for (entry of waitingEntries(); track entry.request.id) {
                  <div
                    class="tw-rounded-lg tw-border tw-border-solid tw-border-border-base tw-p-4"
                    data-testid="getting-back-in-waiting-item"
                  >
                    <p
                      bitTypography="body1"
                      class="tw-mb-2"
                      data-testid="getting-back-in-waiting-lead"
                    >
                      {{ entry.words.lead }}
                    </p>

                    @if (
                      entry.words.device != null ||
                      entry.request.location != null ||
                      entry.request.ipAddress != null
                    ) {
                      <dl class="tw-mb-2 tw-text-sm">
                        @if (entry.words.device != null) {
                          <dt class="tw-font-medium">
                            {{ "keykeeperApproveSignInDevice" | i18n }}
                          </dt>
                          <dd class="tw-mb-1" data-testid="getting-back-in-waiting-device">
                            {{ entry.words.device }}
                          </dd>
                        }
                        @if (
                          entry.request.location != null ||
                          (w.locationSource != null && entry.request.ipAddress != null)
                        ) {
                          <dt class="tw-font-medium">{{ "keykeeperApproveSignInWhere" | i18n }}</dt>
                          <dd class="tw-mb-1" data-testid="getting-back-in-waiting-where">
                            {{
                              entry.request.location ??
                                ("keykeeperApproveSignInUnknownLocation" | i18n)
                            }}
                            @if (entry.request.ipAddress) {
                              <span class="tw-text-muted">({{ entry.request.ipAddress }})</span>
                            }
                          </dd>
                        } @else if (entry.request.ipAddress != null) {
                          <dt class="tw-font-medium">
                            {{ "keykeeperApproveSignInAddress" | i18n }}
                          </dt>
                          <dd class="tw-mb-1" data-testid="getting-back-in-waiting-address">
                            {{ entry.request.ipAddress }}
                          </dd>
                        }
                      </dl>
                    }

                    @if (entry.words.whenEnds) {
                      <p
                        bitTypography="body2"
                        class="tw-mb-2"
                        data-testid="getting-back-in-waiting-when"
                      >
                        {{ entry.words.whenEnds }}
                      </p>
                    }

                    @if (entry.words.endsTwoStep) {
                      <p
                        bitTypography="body2"
                        class="tw-mb-2"
                        data-testid="getting-back-in-waiting-ends-two-step"
                      >
                        {{ entry.words.endsTwoStep }}
                      </p>
                    }

                    @if (entry.request.mayCancel) {
                      <button
                        id="getting-back-in_button_cancel-waiting"
                        data-testid="getting-back-in-waiting-cancel"
                        bitButton
                        type="button"
                        buttonType="secondary"
                        size="small"
                        [disabled]="busy()"
                        (click)="cancelWaitingItem(entry.request)"
                      >
                        {{ "keykeeperGettingBackInCancel" | i18n }}
                      </button>
                    } @else if (entry.words.policyNote) {
                      <p
                        bitTypography="body2"
                        class="tw-mb-0 tw-text-fg-body-subtle"
                        data-testid="getting-back-in-waiting-cannot-cancel"
                      >
                        {{ entry.words.policyNote }}
                      </p>
                    }
                  </div>
                }
              </div>

              @if (w.locationSource; as src) {
                @if (hasPlacedWaitingLocation()) {
                  <p
                    class="tw-mt-2 tw-mb-0 tw-text-xs tw-text-muted"
                    data-testid="getting-back-in-waiting-location-credit"
                  >
                    @if (src.url) {
                      <a bitLink [href]="src.url" target="_blank" rel="noreferrer">{{
                        src.name
                      }}</a>
                    } @else {
                      {{ src.name }}
                    }
                  </p>
                }
              }
            }
          </bit-section>

          <!-- 5. Ended in the last 7 days -->
          <bit-section disableMargin data-testid="getting-back-in-recent-section">
            <bit-section-header>
              <h2 bitTypography="h2">{{ "keykeeperGettingBackInRecentTitle" | i18n }}</h2>
            </bit-section-header>

            @if (recentEntries().length === 0) {
              <p bitTypography="body1" data-testid="getting-back-in-recent-empty">
                {{ "keykeeperGettingBackInRecentEmpty" | i18n }}
              </p>
            } @else {
              <div class="tw-flex tw-flex-col tw-gap-2">
                @for (entry of recentEntries(); track entry.item.id) {
                  <div
                    class="tw-flex tw-flex-wrap tw-items-center tw-gap-2 tw-rounded-lg tw-border tw-border-solid tw-border-border-base tw-p-3"
                    data-testid="getting-back-in-recent-item"
                  >
                    <span bitTypography="body2" data-testid="getting-back-in-recent-sentence">
                      {{ entry.words.sentence }}
                    </span>
                    @if (
                      entry.words.actionLabel &&
                      !(entry.item.what === "finished" && entry.item.thisDevice)
                    ) {
                      <button
                        id="getting-back-in_button_recent-action"
                        data-testid="getting-back-in-recent-action"
                        type="button"
                        bitLink
                        (click)="actOnRecentItem(entry.item, entry.words.action)"
                      >
                        {{ entry.words.actionLabel }}
                      </button>
                      @if (entry.words.historyLabel) {
                        <button
                          id="getting-back-in_button_recent-history"
                          data-testid="getting-back-in-recent-history"
                          type="button"
                          bitLink
                          (click)="actOnRecentItem(entry.item, 'sign-in-history')"
                        >
                          {{ entry.words.historyLabel }}
                        </button>
                      }
                    }
                  </div>
                }
              </div>
            }
          </bit-section>
        }
      }
    </div>
  `,
})
export class KeykeeperGettingBackInComponent implements OnInit {
  private readonly gettingBackInService = inject(KeykeeperGettingBackInService);
  private readonly apiService = inject(ApiService);
  private readonly accountService = inject(AccountService);
  private readonly keyService = inject(KeyService);
  private readonly wayBackService = inject(KeykeeperWayBackService);
  private readonly emergencyAccessService = inject(EmergencyAccessService, { optional: true });
  private readonly userVerificationService = inject(UserVerificationService);
  private readonly dialogService = inject(DialogService);
  private readonly toastService = inject(ToastService, { optional: true });
  private readonly router = inject(Router, { optional: true });
  private readonly i18nService = inject(I18nService);

  protected readonly String = String;

  protected readonly loading = signal<boolean>(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly settings = signal<KeykeeperRecoverySettings | null>(null);
  protected readonly waitingList = signal<KeykeeperWaitingRecoveryList | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<boolean>(false);
  protected readonly hasLegacyTakeoverContact = signal<boolean>(false);
  /** Who else could get them back in, as the server says; null when it can't say. */
  private readonly wayBack = signal<WayBack | null>(null);

  protected readonly codeWaitControl = new FormControl<string>("72", { nonNullable: true });
  protected readonly secondStepWaitControl = new FormControl<string>("168", { nonNullable: true });
  protected readonly strictControl = new FormControl<boolean>(false, { nonNullable: true });
  protected readonly passkeyOnlyControl = new FormControl<boolean>(false, { nonNullable: true });

  private readonly translate = (key: string, ...args: string[]): string =>
    this.i18nService.t(key, ...args);

  protected readonly codeMadeOnSentence = computed(() => {
    const createdAt = this.settings()?.code?.createdAt;
    if (!createdAt) {
      return "";
    }
    const formatted = formatRecoveryCodeDate(createdAt, this.i18nService.translationLocale);
    return this.i18nService.t("keykeeperGettingBackInCodeMadeOn", formatted);
  });

  protected readonly codeWaitOptions = computed(() =>
    this.optionsForHours(this.settings()?.waits.code.hours ?? 72),
  );

  protected readonly secondStepWaitOptions = computed(() =>
    this.optionsForHours(this.settings()?.waits.secondStep.hours ?? 168),
  );

  protected readonly codeWaitLoweringText = computed(() => {
    const wait = this.settings()?.waits.code;
    return wait
      ? formatWaitLowering(wait, this.translate, this.i18nService.translationLocale)
      : null;
  });

  protected readonly secondStepWaitLoweringText = computed(() => {
    const wait = this.settings()?.waits.secondStep;
    return wait
      ? formatWaitLowering(wait, this.translate, this.i18nService.translationLocale)
      : null;
  });

  /** An organization's own owner, while its rule covers them. */
  protected readonly secondStepWaitAtLeastText = computed(() => {
    const atLeast = this.settings()?.waits.secondStep.atLeast;
    return atLeast != null
      ? formatWaitAtLeast(atLeast, this.translate, this.i18nService.translationLocale)
      : null;
  });

  protected readonly policySentence = computed(() => {
    const strict = this.settings()?.strict;
    if (strict == null || strict.policy === KeykeeperStrictPolicy.Members) {
      return null;
    }
    const org = strict.organization ?? "";
    if (strict.policy === KeykeeperStrictPolicy.On) {
      return this.i18nService.t("keykeeperGettingBackInPolicyOn", org);
    }
    return this.i18nService.t("keykeeperGettingBackInPolicyOff", org);
  });

  /**
   * What an organization can do for them, from the server's answer and never
   * from being enrolled: an organization's only owner is enrolled, and nobody
   * there can reset their master password. Nothing when the server can't say.
   */
  protected readonly orgRecoverySentence = computed(() => {
    const found = this.wayBack();
    if (found == null) {
      return null;
    }
    if (found.byOrganization) {
      return this.i18nService.t("keykeeperGettingBackInStrictOrgRecovery");
    }
    if (found.waitingFor) {
      return this.i18nService.t("keykeeperGettingBackInOrgOnceIn", found.waitingFor);
    }
    const [owned] = found.onlyOwnerOf;
    return owned == null
      ? null
      : `${WAY_BACK_REMINDER.onlyOwner(owned.name)} ${WAY_BACK_REMINDER.adminCant}`;
  });

  protected readonly strictTurningOffSentence = computed(() =>
    formatTurningOffSentence(
      "strict",
      this.settings()?.strict.turningOff ?? null,
      this.translate,
      this.i18nService.translationLocale,
    ),
  );

  protected readonly passkeyOnlyTurningOffSentence = computed(() =>
    formatTurningOffSentence(
      "passkeyOnly",
      this.settings()?.strict.passkeyOnlyTurningOff ?? null,
      this.translate,
      this.i18nService.translationLocale,
    ),
  );

  protected readonly waitingEntries = computed(() =>
    (this.waitingList()?.data ?? []).map((request) => ({
      request,
      words: keykeeperWaitingRecoveryWords(
        request,
        this.translate,
        this.i18nService.translationLocale,
      ),
    })),
  );

  protected readonly hasPlacedWaitingLocation = computed(() =>
    (this.waitingList()?.data ?? []).some((r) => r.location != null),
  );

  protected readonly recentEntries = computed(() =>
    (this.waitingList()?.recent ?? [])
      .map((item) => {
        const words = keykeeperEndedRecoveryWords(
          item,
          this.translate,
          this.i18nService.translationLocale,
        );
        return words == null ? null : { item, words };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry != null),
  );

  constructor() {
    this.strictControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((next) => void this.onStrictToggle(next));
  }

  async ngOnInit(): Promise<void> {
    try {
      const loaded = await this.gettingBackInService.getSettings();
      this.applySettings(loaded);
      await Promise.all([this.loadAccountContext(), this.loadWaiting()]);
    } catch (e) {
      this.loadError.set(keykeeperSettingsErrorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected waitOptionLabel(hours: number): string {
    return formatWaitDuration(hours, this.translate, false);
  }

  protected async makeRecoveryCode(replacing: boolean): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.error.set(null);

    const account = await firstValueFrom(this.accountService.activeAccount$);
    const userId = account?.id;
    const email = account?.email ?? "";
    const userKey = userId != null ? await firstValueFrom(this.keyService.userKey$(userId)) : null;
    if (userKey == null) {
      this.showErrorMessage(this.i18nService.t("keykeeperGettingBackInUnlockFirst"));
      return;
    }

    const masterPasswordHash = await this.askForMasterPasswordHash();
    if (masterPasswordHash == null) {
      return;
    }

    const dialogResult = await KeykeeperMakeRecoveryCodeDialogComponent.open(this.dialogService, {
      email,
      userKey,
      sendsEmail: this.settings()?.sendsEmail !== false,
      replacing,
    });
    if (dialogResult == null) {
      return;
    }

    // A key change makes the new sheet for the new key itself, so nothing is
    // saved here first (one sheet, not two).
    if (dialogResult.rotateKey) {
      KeyRotationDialogComponent.open(this.dialogService);
      return;
    }
    const code = dialogResult.code;
    // The sheet was shown and checked before this is sent: a failure also
    // says the new one wasn't saved and the old one still works, or, when no
    // answer came, to keep both (new-sheet.ts).
    await this.runChange(
      async () => {
        const updated = await this.gettingBackInService.saveRecoveryCode(
          masterPasswordHash,
          code.proofHash,
          code.wrap,
        );
        this.applySettings(updated);
      },
      (e, message) =>
        keykeeperWithNewSheetSentence(
          // No answer has no server sentence: ours, not the browser's.
          e instanceof ErrorResponse ? message : plainErrorMessage(e),
          keykeeperNewSheetSentence(e, { path: "code", sent: true }, this.translate),
        ),
    );
  }

  protected async turnOffRecoveryCode(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.error.set(null);

    const dialogResult = await KeykeeperTurnOffRecoveryCodeDialogComponent.open(this.dialogService);
    if (dialogResult == null) {
      return;
    }

    const masterPasswordHash = await this.askForMasterPasswordHash();
    if (masterPasswordHash == null) {
      return;
    }

    await this.runChange(async () => {
      const updated = await this.gettingBackInService.turnOffRecoveryCode(masterPasswordHash);
      this.applySettings(updated);
      if (dialogResult.rotateKey) {
        KeyRotationDialogComponent.open(this.dialogService);
      }
    });
  }

  protected async onCodeWaitChange(): Promise<void> {
    const current = this.settings();
    if (current == null || this.busy()) {
      this.syncControls(current);
      return;
    }
    const chosen = Number(this.codeWaitControl.value);
    if (!Number.isSafeInteger(chosen)) {
      this.syncControls(current);
      return;
    }
    if (chosen === current.waits.code.hours && current.waits.code.lowered == null) {
      return;
    }

    this.error.set(null);
    const verificationOptions: Pick<UserVerificationDialogOptions, "calloutOptions"> =
      chosen === 0
        ? {
            calloutOptions: {
              text: "keykeeperGettingBackInCodeWaitNoneWarning",
              type: "warning",
            },
          }
        : {};

    const masterPasswordHash = await this.askForMasterPasswordHash(verificationOptions);
    if (masterPasswordHash == null) {
      this.syncControls(this.settings());
      return;
    }

    await this.runChange(async () => {
      const updated = await this.gettingBackInService.saveCodeWait(masterPasswordHash, chosen);
      this.applySettings(updated);
    });
  }

  protected async onSecondStepWaitChange(): Promise<void> {
    const current = this.settings();
    if (current == null || this.busy()) {
      this.syncControls(current);
      return;
    }
    const chosen = Number(this.secondStepWaitControl.value);
    if (!Number.isSafeInteger(chosen)) {
      this.syncControls(current);
      return;
    }
    if (chosen === current.waits.secondStep.hours && current.waits.secondStep.lowered == null) {
      return;
    }

    this.error.set(null);
    const verificationOptions: Pick<UserVerificationDialogOptions, "calloutOptions"> =
      chosen < 168
        ? {
            calloutOptions: {
              text: "keykeeperGettingBackInSecondStepWaitShortWarning",
              type: "warning",
            },
          }
        : {};

    const masterPasswordHash = await this.askForMasterPasswordHash(verificationOptions);
    if (masterPasswordHash == null) {
      this.syncControls(this.settings());
      return;
    }

    await this.runChange(async () => {
      const updated = await this.gettingBackInService.saveSecondStepWait(
        masterPasswordHash,
        chosen,
      );
      this.applySettings(updated);
    });
  }

  private async onStrictToggle(next: boolean): Promise<void> {
    const current = this.settings();
    if (current == null || this.busy() || current.strict.policy !== KeykeeperStrictPolicy.Members) {
      this.syncControls(current);
      return;
    }
    if (next === current.strict.on) {
      return;
    }

    this.error.set(null);

    if (next) {
      const dialogResult = await KeykeeperTurnOnStrictDialogComponent.open(this.dialogService);
      if (dialogResult == null) {
        this.syncControls(this.settings());
        return;
      }

      const masterPasswordHash = await this.askForMasterPasswordHash();
      if (masterPasswordHash == null) {
        this.syncControls(this.settings());
        return;
      }

      await this.runChange(async () => {
        const updated = await this.gettingBackInService.turnOnStrict(masterPasswordHash);
        this.applySettings(updated);
        if (dialogResult.rotateKey) {
          KeyRotationDialogComponent.open(this.dialogService);
        }
      });
      return;
    }

    const masterPasswordHash = await this.askForMasterPasswordHash({
      bodyText: "keykeeperGettingBackInStrictTurnOffBody",
    });
    if (masterPasswordHash == null) {
      this.syncControls(this.settings());
      return;
    }

    await this.runChange(async () => {
      const updated = await this.gettingBackInService.turnOffStrict(masterPasswordHash, false);
      this.applySettings(updated);
    });
  }

  protected async onPasskeyOnlyToggle(): Promise<void> {
    const current = this.settings();
    if (current == null || !current.strict.on || this.busy()) {
      this.syncControls(current);
      return;
    }
    const next = this.passkeyOnlyControl.value;
    if (next === current.strict.passkeyOnly) {
      return;
    }

    this.error.set(null);

    if (next) {
      const masterPasswordHash = await this.askForMasterPasswordHash();
      if (masterPasswordHash == null) {
        this.syncControls(this.settings());
        return;
      }

      await this.runChange(async () => {
        const updated = await this.gettingBackInService.turnOnPasskeyOnly(
          masterPasswordHash,
          this.i18nService.t("keykeeperSecondStepNoKeyReturned"),
        );
        this.applySettings(updated);
      });
      return;
    }

    const masterPasswordHash = await this.askForMasterPasswordHash({
      bodyText: "keykeeperGettingBackInPasskeyOnlyTurnOffBody",
    });
    if (masterPasswordHash == null) {
      this.syncControls(this.settings());
      return;
    }

    await this.runChange(async () => {
      const updated = await this.gettingBackInService.turnOffStrict(masterPasswordHash, true);
      this.applySettings(updated);
    });
  }

  protected async cancelTurnOff(requestId: string): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.error.set(null);
    await this.runChange(async () => {
      const updated = await this.gettingBackInService.cancelRequest(requestId);
      this.applySettings(updated);
      if (this.waitingList() != null) {
        await this.loadWaiting();
      }
    });
  }

  protected async cancelWaitingItem(request: KeykeeperWaitingRecoveryRequest): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.error.set(null);
    let afterCancelFix: ReturnType<typeof keykeeperAfterCancelWords> = null;
    let deviceIdentifier: string | null = request.deviceIdentifier;

    await this.runChange(async () => {
      const canceled = await this.gettingBackInService.cancelWaitingRequest(request.id);
      deviceIdentifier = canceled.deviceIdentifier ?? request.deviceIdentifier;
      afterCancelFix = keykeeperAfterCancelWords(
        {
          kind: canceled.kind || request.kind,
          device: canceled.device ?? request.device,
          afterRelease: canceled.afterRelease,
        },
        this.translate,
      );
      const [updated] = await Promise.all([
        this.gettingBackInService.getSettings(),
        this.loadWaiting(),
      ]);
      this.applySettings(updated);
    });

    if (afterCancelFix == null) {
      return;
    }
    const ref = KeykeeperRecoveryPromptDialogComponent.open(this.dialogService, {
      mode: "after-cancel",
      afterCancel: afterCancelFix,
      deviceIdentifier,
    });
    if (ref?.closed == null) {
      return;
    }
    const result = await firstValueFrom(ref.closed);
    if (result?.outcome !== "canceled") {
      return;
    }
    // A new code with a key change ticked: the key change makes the one new
    // sheet for the new key, so no code is made first (one sheet, not two).
    if (result.fixAction === "make-code" && !result.rotateKey) {
      await this.makeRecoveryCode(this.settings()?.code != null);
    } else if (result.fixAction === "change-password") {
      await this.router?.navigate(["/settings/security/password"]);
    } else if (result.fixAction === "sign-out-device") {
      await this.router?.navigate(["/settings/security/sign-in-history"]);
    }
    if (result.rotateKey) {
      KeyRotationDialogComponent.open(this.dialogService);
    }
  }

  protected async actOnRecentItem(
    item: KeykeeperEndedRecoveryRequest,
    action: KeykeeperEndedNoticeAction | null,
  ): Promise<void> {
    if (action === "not-me") {
      // Asks first, then says what the email link's page says.
      const done = await keykeeperAnswerRecoveredNotMe(
        { id: item.id, device: item.device },
        {
          apiService: this.apiService,
          dialogService: this.dialogService,
          i18nService: this.i18nService,
        },
      );
      if (done != null) {
        await this.loadWaiting();
      }
    } else if (action === "sign-in-history") {
      await this.router?.navigate(["/settings/security/sign-in-history"]);
    } else if (action === "make-code") {
      await this.makeRecoveryCode(this.settings()?.code != null);
    }
  }

  private async loadWaiting(): Promise<void> {
    try {
      this.waitingList.set(await this.gettingBackInService.getWaiting());
    } catch {
      // Optional list: leave the rest of Getting back in working if unavailable.
    }
  }

  private async loadAccountContext(): Promise<void> {
    this.wayBack.set(await this.wayBackService.load());

    if (this.emergencyAccessService != null) {
      try {
        const trusted = (await this.emergencyAccessService.getEmergencyAccessTrusted()) ?? [];
        this.hasLegacyTakeoverContact.set(
          trusted.some(
            (contact) =>
              contact.type === EmergencyAccessType.Takeover &&
              CONFIRMED_EMERGENCY_STATUSES.has(contact.status),
          ),
        );
      } catch {
        this.hasLegacyTakeoverContact.set(false);
      }
    }
  }

  private optionsForHours(currentHours: number): number[] {
    const base: number[] = [...KEYKEEPER_WAIT_OPTIONS];
    if (!base.includes(currentHours)) {
      base.push(currentHours);
      base.sort((a, b) => a - b);
    }
    return base;
  }

  private applySettings(next: KeykeeperRecoverySettings): void {
    this.settings.set(next);
    this.syncControls(next);
  }

  private syncControls(current: KeykeeperRecoverySettings | null, busy = this.busy()): void {
    if (current == null) {
      return;
    }
    this.codeWaitControl.setValue(String(current.waits.code.hours), { emitEvent: false });
    this.secondStepWaitControl.setValue(String(current.waits.secondStep.hours), {
      emitEvent: false,
    });
    this.strictControl.setValue(current.strict.on, { emitEvent: false });
    this.passkeyOnlyControl.setValue(current.strict.passkeyOnly, { emitEvent: false });

    if (busy) {
      this.codeWaitControl.disable({ emitEvent: false });
      this.secondStepWaitControl.disable({ emitEvent: false });
      this.strictControl.disable({ emitEvent: false });
      this.passkeyOnlyControl.disable({ emitEvent: false });
      return;
    }

    this.codeWaitControl.enable({ emitEvent: false });
    this.secondStepWaitControl.enable({ emitEvent: false });
    this.passkeyOnlyControl.enable({ emitEvent: false });
    if (current.strict.policy !== KeykeeperStrictPolicy.Members) {
      this.strictControl.disable({ emitEvent: false });
    } else {
      this.strictControl.enable({ emitEvent: false });
    }
  }

  private async askForMasterPasswordHash(
    options: Pick<UserVerificationDialogOptions, "bodyText" | "calloutOptions"> = {},
  ): Promise<string | null> {
    let verifiedHash: string | null = null;
    const result = await UserVerificationDialogComponent.open(this.dialogService, {
      title: "keykeeperGettingBackIn",
      ...options,
      verificationType: {
        type: "custom",
        verificationFn: async (secret) => {
          const verified = await this.userVerificationService.verifyUser(secret);
          if (verified === false) {
            return false;
          }
          const request = await this.userVerificationService.buildRequest(
            secret as ServerSideVerification,
          );
          verifiedHash = request?.masterPasswordHash ?? "";
          return true;
        },
      },
    });
    if (result.userAction === "confirm" && result.verificationSuccess && verifiedHash != null) {
      return verifiedHash;
    }
    return null;
  }

  private async runChange(
    action: () => Promise<void>,
    describe: (e: unknown, message: string) => string = (_e, message) => message,
  ): Promise<void> {
    this.busy.set(true);
    this.syncControls(this.settings(), true);
    try {
      await action();
    } catch (e) {
      this.showErrorMessage(describe(e, keykeeperSettingsErrorMessage(e)));
    } finally {
      this.busy.set(false);
      this.syncControls(this.settings(), false);
    }
  }

  private showErrorMessage(message: string): void {
    this.error.set(message);
    this.toastService?.showToast({ variant: "error", title: "", message });
  }
}
