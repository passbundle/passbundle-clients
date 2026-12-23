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
import { firstValueFrom } from "rxjs";

import {
  UserVerificationDialogComponent,
  UserVerificationDialogOptions,
} from "@bitwarden/auth/angular";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { ServerSideVerification } from "@bitwarden/common/auth/types/verification";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  DialogService,
  FormFieldModule,
  IconModule,
  InputModule,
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

import {
  formatRecoveryCodeDate,
  formatTurningOffSentence,
  formatWaitDuration,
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
    ReactiveFormsModule,
    SectionComponent,
    SectionHeaderComponent,
    SwitchComponent,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-getting-back-in">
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
        <bit-section disableMargin data-testid="getting-back-in-strict-section">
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

          @if (hasOrgAccountRecovery()) {
            <p
              bitTypography="body2"
              class="tw-mb-2 tw-text-fg-body-subtle"
              data-testid="getting-back-in-org-recovery-note"
            >
              {{ "keykeeperGettingBackInStrictOrgRecovery" | i18n }}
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
      }
    </div>
  `,
})
export class KeykeeperGettingBackInComponent implements OnInit {
  private readonly gettingBackInService = inject(KeykeeperGettingBackInService);
  private readonly accountService = inject(AccountService);
  private readonly keyService = inject(KeyService);
  private readonly organizationService = inject(OrganizationService, { optional: true });
  private readonly emergencyAccessService = inject(EmergencyAccessService, { optional: true });
  private readonly userVerificationService = inject(UserVerificationService);
  private readonly dialogService = inject(DialogService);
  private readonly toastService = inject(ToastService, { optional: true });
  private readonly i18nService = inject(I18nService);

  protected readonly String = String;

  protected readonly loading = signal<boolean>(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly settings = signal<KeykeeperRecoverySettings | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<boolean>(false);
  protected readonly hasLegacyTakeoverContact = signal<boolean>(false);
  protected readonly hasOrgAccountRecovery = signal<boolean>(false);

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

  constructor() {
    this.strictControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((next) => void this.onStrictToggle(next));
  }

  async ngOnInit(): Promise<void> {
    try {
      const loaded = await this.gettingBackInService.getSettings();
      this.applySettings(loaded);
      await this.loadAccountContext();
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

    await this.runChange(async () => {
      const updated = await this.gettingBackInService.saveRecoveryCode(
        masterPasswordHash,
        dialogResult.code.proofHash,
        dialogResult.code.wrap,
      );
      this.applySettings(updated);
      if (dialogResult.rotateKey) {
        KeyRotationDialogComponent.open(this.dialogService);
      }
    });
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
    });
  }

  private async loadAccountContext(): Promise<void> {
    const account = await firstValueFrom(this.accountService.activeAccount$);
    const userId = account?.id;

    if (userId != null && this.organizationService != null) {
      try {
        const orgs = (await firstValueFrom(this.organizationService.organizations$(userId))) ?? [];
        this.hasOrgAccountRecovery.set(orgs.some((org) => org.resetPasswordEnrolled === true));
      } catch {
        this.hasOrgAccountRecovery.set(false);
      }
    }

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

  private async runChange(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.syncControls(this.settings(), true);
    try {
      await action();
    } catch (e) {
      this.showErrorMessage(keykeeperSettingsErrorMessage(e));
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
