import { CommonModule } from "@angular/common";
import {
  ChangeDetectorRef,
  Component,
  DestroyRef,
  EventEmitter,
  inject,
  Input,
  OnChanges,
  OnInit,
  Output,
  SimpleChanges,
  ViewChild,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  ReactiveFormsModule,
  FormBuilder,
  ValidationErrors,
  Validators,
  FormControl,
} from "@angular/forms";
import { firstValueFrom } from "rxjs";

import { JslibModule } from "@bitwarden/angular/jslib.module";
import {
  PasswordStrengthScore,
  PasswordStrengthV2Component,
} from "@bitwarden/angular/tools/password-strength/password-strength-v2.component";
import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import {
  MASTER_PASSWORD_FEWEST,
  MASTER_PASSWORD_MESSAGE_KEYS,
  MasterPasswordAccount,
  masterPasswordProblem,
  MasterPasswordSuggestionPolicy,
  suggestMasterPassword,
} from "@bitwarden/common/key-management/keykeeper/master-password-rules";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  AsyncActionsModule,
  ButtonModule,
  CheckboxModule,
  DialogService,
  FormFieldModule,
  IconButtonModule,
  IconModule,
  InputModule,
  LinkModule,
  ToastService,
  Translation,
} from "@bitwarden/components";
import { PasswordGenerationServiceAbstraction } from "@bitwarden/generator-legacy";
import { KdfConfigService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { KdfConfig } from "@bitwarden/legacy-crypto";

import { PasswordCalloutComponent } from "../password-callout/password-callout.component";
import { compareInputs, ValidationGoal } from "../validators/compare-inputs.validator";

import { NEW_ACCOUNT_KDF_CONFIG } from "./keykeeper-new-account-kdf";
import { PasswordInputResult } from "./password-input-result";

/**
 * Determines which form elements will be displayed in the UI
 * and which cryptographic keys will be created and emitted.
 */
// FIXME: update to use a const object instead of a typescript enum
// eslint-disable-next-line @bitwarden/platform/no-enums
export enum InputPasswordFlow {
  /**
   * Form Fields: `[newPassword, newPasswordConfirm, newPasswordHint, checkForBreaches]`
   *
   * Note: this flow does not receive an active account `userId` as an `@Input`
   */
  SetInitialPasswordAccountRegistration,
  /**
   * Form Fields: `[newPassword, newPasswordConfirm, newPasswordHint, checkForBreaches]`
   */
  SetInitialPasswordAuthedUser,
  /**
   * Form Fields: `[currentPassword, newPassword, newPasswordConfirm, newPasswordHint, checkForBreaches]`
   */
  ChangePassword,
  /**
   * Form Fields: `[currentPassword, newPassword, newPasswordConfirm, newPasswordHint, checkForBreaches, rotateUserKey]`
   */
  ChangePasswordWithOptionalUserKeyRotation,
  /**
   * This flow is used when a user changes the password for another user's account, such as:
   * - Emergency Access Takeover
   * - Account Recovery
   *
   * Since both of those processes use a dialog, the `InputPasswordComponent` will not display
   * buttons for `ChangePasswordDelegation` because the dialog will have its own buttons.
   *
   * Form Fields: `[newPassword, newPasswordConfirm]`
   *
   * Note: this flow does not receive an active account `userId` or `email` as `@Input`s
   */
  ChangePasswordDelegation,
  /**
   * Keykeeper: the end of an account recovery (DESIGN.md, "The recovery code
   * (D47.1)", "Using it", step 8): the person's own new master password, by
   * the rules and with the guide as changing it has them, with no current
   * password and nobody signed in yet.
   *
   * Form Fields: `[newPassword, newPasswordConfirm]`
   *
   * Note: this flow receives the account's `email` and its KDF settings
   * (`keykeeperKdfConfig`, which stay the account's) as `@Input`s, and no `userId`
   */
  KeykeeperRecovery,
}

interface InputPasswordForm {
  currentPassword?: FormControl<string>;

  newPassword: FormControl<string>;
  newPasswordConfirm: FormControl<string>;
  newPasswordHint?: FormControl<string>;

  checkForBreaches?: FormControl<boolean>;
  rotateUserKey?: FormControl<boolean>;
}

// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "auth-input-password",
  templateUrl: "./input-password.component.html",
  imports: [
    CommonModule,
    AsyncActionsModule,
    ButtonModule,
    CheckboxModule,
    FormFieldModule,
    IconButtonModule,
    IconModule,
    InputModule,
    JslibModule,
    PasswordCalloutComponent,
    PasswordStrengthV2Component,
    ReactiveFormsModule,
    LinkModule,
  ],
})
export class InputPasswordComponent implements OnInit, OnChanges {
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @ViewChild(PasswordStrengthV2Component) passwordStrengthComponent:
    PasswordStrengthV2Component | undefined = undefined;

  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-output-emitter-ref
  @Output() onPasswordFormSubmit = new EventEmitter<PasswordInputResult>();
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-output-emitter-ref
  @Output() onSecondaryButtonClick = new EventEmitter<void>();
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-output-emitter-ref
  @Output() isSubmitting = new EventEmitter<boolean>();

  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input({ required: true }) flow!: InputPasswordFlow;

  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input({ transform: (val: string) => val?.trim().toLowerCase() }) email?: string;
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() userId?: UserId;
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() loading = false;
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() masterPasswordPolicyOptions?: MasterPasswordPolicyOptions;

  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() inlineButtons = false;
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() primaryButtonText?: Translation;
  protected primaryButtonTextStr: string = "";
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() secondaryButtonText?: Translation;
  protected secondaryButtonTextStr: string = "";

  // Keykeeper: whose master password it is, for the rules, in the flows that
  // pass no `email` (a takeover, an admin's account recovery): their email and
  // name, where the dialog has them.
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() keykeeperAccount?: MasterPasswordAccount;

  // Keykeeper: the account's own KDF settings, in the flow that ends a
  // recovery, where nobody is signed in to read them from.
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() keykeeperKdfConfig?: KdfConfig;

  // Keykeeper: whether the organization they're joining could reset it, which
  // the page says below the form, so the guide says only that we can't.
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() keykeeperOrganizationResets = false;

  protected InputPasswordFlow = InputPasswordFlow;
  private kdfConfig: KdfConfig | null = null;
  private minHintLength = 0;
  protected maxHintLength = 50;
  // Keykeeper: the master password rules' 15 (master-password-rules.ts), not upstream's 12.
  protected minPasswordLength = MASTER_PASSWORD_FEWEST;
  protected minPasswordMsg = "";
  protected passwordStrengthScore: PasswordStrengthScore = 0;
  protected showErrorSummary = false;
  protected showPassword = false;

  // Keykeeper: the account's name, which the rules count as easy to guess.
  // Whether the breach check was made is in the result, for the page that
  // saves the password to keep once it's saved (KeykeeperMasterPasswordRecheck).
  private readonly keykeeperAccountService = inject(AccountService, { optional: true });
  private keykeeperName: string | null = null;
  private keykeeperBreachUnchecked = false;
  // Keykeeper: while a submit is under way, "Suggest one" waits, and a change
  // to the fields meanwhile makes its answer stale: it's let go.
  protected keykeeperSubmitting = false;
  // Keykeeper: the current master password's own show and hide, apart from
  // the new one's, which "Suggest one" shows.
  protected showCurrentPassword = false;

  protected formGroup = this.formBuilder.nonNullable.group<InputPasswordForm>(
    {
      newPassword: this.formBuilder.nonNullable.control("", [
        Validators.required,
        // Keykeeper: the master password rules, in place of upstream's
        // 12-character minimum; the first problem is said under the field.
        (control: AbstractControl) => this.keykeeperRules(control),
      ]),
      newPasswordConfirm: this.formBuilder.nonNullable.control("", Validators.required),
    },
    {
      validators: [
        compareInputs(
          ValidationGoal.InputsShouldMatch,
          "newPassword",
          "newPasswordConfirm",
          this.i18nService.t("masterPassDoesntMatch"),
        ),
      ],
    },
  );

  protected get minPasswordLengthMsg() {
    return this.i18nService.t("characterMinimum", this.keykeeperFewest);
  }

  /**
   * Keykeeper: the fewest characters taken: the rules' minimum, or the
   * organization's policy's where it asks for more (R8: the rules are a floor,
   * and the policy adds to them). Every length on the page is this one.
   */
  protected get keykeeperFewest(): number {
    return Math.max(this.minPasswordLength, this.masterPasswordPolicyOptions?.minLength ?? 0);
  }

  /**
   * Keykeeper: the guide's words above the fields (DESIGN.md, "Master password
   * rules (D47.3)"), or null where someone sets another person's master
   * password. The one text, but for a longer length an organization asks for,
   * and for someone whose organization could reset it.
   */
  protected get keykeeperGuideKey(): string | null {
    if (this.flow === InputPasswordFlow.ChangePasswordDelegation) {
      return null;
    }
    if (this.keykeeperOrganizationResets) {
      return "keykeeperMasterPasswordGuideJoining";
    }
    return this.keykeeperFewest > this.minPasswordLength
      ? "keykeeperMasterPasswordGuideLonger"
      : "keykeeperMasterPasswordGuide";
  }

  constructor(
    private auditService: AuditService,
    private cipherService: CipherService,
    private readonly cdr: ChangeDetectorRef,
    private dialogService: DialogService,
    private readonly destroyRef: DestroyRef,
    private formBuilder: FormBuilder,
    private i18nService: I18nService,
    private kdfConfigService: KdfConfigService,
    private masterPasswordService: MasterPasswordServiceAbstraction,
    private passwordGenerationService: PasswordGenerationServiceAbstraction,
    private platformUtilsService: PlatformUtilsService,
    private policyService: PolicyService,
    private toastService: ToastService,
    private validationService: ValidationService,
  ) {}

  ngOnInit(): void {
    this.addFormFieldsIfNecessary();
    this.setButtonText();

    this.formGroup.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.cdr.markForCheck());

    // Keykeeper: the rules read the email, which is an input, and the name.
    this.formGroup.controls.newPassword.updateValueAndValidity();
    void this.keykeeperLoadName();
  }

  /** Keykeeper: whose password it is can arrive late (a sign-up's name): the rules read it again. */
  ngOnChanges(changes: SimpleChanges): void {
    if (changes["keykeeperAccount"] || changes["email"]) {
      this.formGroup.controls.newPassword.updateValueAndValidity();
      this.cdr.markForCheck();
    }
  }

  /** Keykeeper: what the person typed, to tell whether it changed while a submit waited. */
  private keykeeperTyped(): string {
    const value = this.formGroup.getRawValue();
    return JSON.stringify([
      value.currentPassword ?? null,
      value.newPassword,
      value.newPasswordConfirm,
      value.rotateUserKey ?? null,
    ]);
  }

  /** Keykeeper: the signed-in account's name, for the rules. */
  private async keykeeperLoadName(): Promise<void> {
    const userId = this.userId;
    if (userId == null || this.keykeeperAccountService == null) {
      return;
    }
    try {
      const accounts = await firstValueFrom(this.keykeeperAccountService.accounts$);
      this.keykeeperName = accounts[userId]?.name ?? null;
    } catch {
      return;
    }
    this.formGroup.controls.newPassword.updateValueAndValidity();
    this.cdr.markForCheck();
  }

  /** Keykeeper: whose master password it is, as the rules see it. */
  private keykeeperRulesAccount(): MasterPasswordAccount {
    return {
      email: this.email ?? this.keykeeperAccount?.email ?? null,
      name: this.keykeeperName ?? this.keykeeperAccount?.name ?? null,
    };
  }

  /**
   * Keykeeper: the master password rules (DESIGN.md, "Master password rules
   * (D47.3)"; master-password-rules.ts) as the new password's validator: the
   * first problem, in the rules' words. Empty is `required`'s to say. A
   * leaked password is refused on submit, which asks the service.
   */
  private keykeeperRules(control: AbstractControl): ValidationErrors | null {
    const password: unknown = control.value;
    if (typeof password !== "string" || password === "") {
      return null;
    }
    const problem = masterPasswordProblem(password, this.keykeeperRulesAccount());
    if (problem == null) {
      return null;
    }
    return {
      keykeeperMasterPassword: {
        message: this.i18nService.t(MASTER_PASSWORD_MESSAGE_KEYS[problem]),
      },
    };
  }

  /**
   * Keykeeper: "Suggest one", under the field: six random words that the
   * rules take, in both fields and shown, so they can be written down. The
   * field is never filled before it's asked for.
   */
  protected keykeeperSuggest(): void {
    if (this.keykeeperSubmitting) {
      return;
    }
    const suggested = suggestMasterPassword(
      this.keykeeperRulesAccount(),
      undefined,
      this.keykeeperSuggestionPolicy(),
    );
    if (suggested == null) {
      const control = this.formGroup.controls.newPassword;
      control.setErrors({
        ...(control.errors ?? {}),
        keykeeperMasterPassword: {
          message: this.i18nService.t("keykeeperMasterPasswordSuggestFailed"),
        },
      });
      control.markAsTouched();
      this.cdr.markForCheck();
      return;
    }
    this.formGroup.patchValue({ newPassword: suggested, newPasswordConfirm: suggested });
    this.formGroup.controls.newPassword.markAsTouched();
    this.showPassword = true;
    this.passwordStrengthComponent?.updatePasswordStrength(suggested);
  }

  /** Keykeeper: what the organization's policy asks a suggestion for, if there's one. */
  private keykeeperSuggestionPolicy(): MasterPasswordSuggestionPolicy | null {
    const policy = this.masterPasswordPolicyOptions;
    if (policy == null) {
      return null;
    }
    return {
      minLength: policy.minLength,
      requireUpper: policy.requireUpper,
      requireNumbers: policy.requireNumbers,
      requireSpecial: policy.requireSpecial,
    };
  }

  private addFormFieldsIfNecessary() {
    if (this.flow !== InputPasswordFlow.ChangePasswordDelegation) {
      // Keykeeper: the template has no field for the hint (DESIGN.md, "No
      // master password hint (D64)"), so this stays empty.
      this.formGroup.addControl(
        "newPasswordHint",
        this.formBuilder.nonNullable.control("", [
          Validators.minLength(this.minHintLength),
          Validators.maxLength(this.maxHintLength),
        ]),
      );

      this.formGroup.addValidators([
        compareInputs(
          ValidationGoal.InputsShouldNotMatch,
          "newPassword",
          "newPasswordHint",
          this.i18nService.t("hintEqualsPassword"),
        ),
      ]);

      // Keykeeper: no "Check known data breaches" box: a new master password
      // is always checked (DESIGN.md, "Master password rules (D47.3)").
    }

    if (
      this.flow === InputPasswordFlow.ChangePassword ||
      this.flow === InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation
    ) {
      this.formGroup.addControl(
        "currentPassword",
        this.formBuilder.nonNullable.control("", Validators.required),
      );

      this.formGroup.addValidators([
        compareInputs(
          ValidationGoal.InputsShouldNotMatch,
          "currentPassword",
          "newPassword",
          this.i18nService.t("yourNewPasswordCannotBeTheSameAsYourCurrentPassword"),
        ),
      ]);
    }

    if (this.flow === InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation) {
      this.formGroup.addControl("rotateUserKey", this.formBuilder.nonNullable.control(false));
    }
  }

  private setButtonText() {
    if (this.primaryButtonText) {
      this.primaryButtonTextStr = this.i18nService.t(
        this.primaryButtonText.key,
        ...(this.primaryButtonText?.placeholders ?? []),
      );
    }

    if (this.secondaryButtonText) {
      this.secondaryButtonTextStr = this.i18nService.t(
        this.secondaryButtonText.key,
        ...(this.secondaryButtonText?.placeholders ?? []),
      );
    }
  }

  submit = async (): Promise<PasswordInputResult | undefined> => {
    // Keykeeper: one submit at a time, and "Suggest one" waits for it.
    if (this.keykeeperSubmitting) {
      return;
    }
    try {
      this.keykeeperSubmitting = true;
      this.isSubmitting.emit(true);

      this.verifyFlow();

      // Keykeeper: the leaked-password service being out of reach last time
      // says nothing about the password itself: Save asks again, unchanged.
      const shown = this.formGroup.controls.newPassword.errors?.keykeeperMasterPassword;
      if (shown?.transient === true) {
        this.formGroup.controls.newPassword.updateValueAndValidity();
      }

      this.formGroup.markAllAsTouched();

      if (this.formGroup.invalid) {
        this.showErrorSummary = true;
        return;
      }

      const currentPassword = this.formGroup.controls.currentPassword?.value ?? "";
      const newPassword = this.formGroup.controls.newPassword.value;
      const newPasswordHint = this.formGroup.controls.newPasswordHint?.value ?? "";
      const typed = this.keykeeperTyped();

      if (this.flow === InputPasswordFlow.ChangePasswordDelegation) {
        return await this.handleChangePasswordDelegationFlow(newPassword, typed);
      }

      if (!this.email) {
        throw new Error("Email not found.");
      }

      // 1. Determine kdfConfig
      if (this.flow === InputPasswordFlow.SetInitialPasswordAccountRegistration) {
        // Keykeeper: a new account is made with Argon2id at 64 MiB, 6 passes,
        // 4 lanes, not upstream's PBKDF2 (DESIGN.md, "Password KDFs").
        this.kdfConfig = NEW_ACCOUNT_KDF_CONFIG;
      } else if (this.flow === InputPasswordFlow.KeykeeperRecovery) {
        // Keykeeper: the end of a recovery keeps the account's KDF settings.
        this.kdfConfig = this.keykeeperKdfConfig ?? null;
      } else {
        if (!this.userId) {
          throw new Error("userId not found.");
        }
        this.kdfConfig = await firstValueFrom(this.kdfConfigService.getKdfConfig$(this.userId));
      }

      if (this.kdfConfig == null) {
        throw new Error("KdfConfig not found.");
      }

      // 2. Determine salt. Branches on userId presence:
      //   - SetInitialPasswordAccountRegistration: no userId -> derives salt from email via emailToSalt()
      //   - SetInitialPasswordAuthedUser, ChangePassword, ChangePasswordWithOptionalUserKeyRotation:
      //     have an active userId -> retrieves stored salt via saltForUser$()
      //
      // Note: ChangePasswordDelegation (Emergency Access Takeover, Account Recovery) early-returns
      // this component only collects the password for those flows. Salt determination
      // is handled by the parent caller's service, which supplies the target user's email to
      // emailToSalt() (see EmergencyAccessService.takeover, OrganizationUserResetPasswordService.recoverAccount).
      //
      // TODO: PM-32059 — When salt is disconnected from email (Stage 3), replace
      // this.masterPasswordService.emailToSalt(this.email) with a KM-originated salt.
      const salt =
        this.userId != null
          ? await firstValueFrom(this.masterPasswordService.saltForUser$(this.userId))
          : this.masterPasswordService.emailToSalt(this.email);
      if (salt == null) {
        throw new Error("Salt not found.");
      }

      // 3. Verify new password
      const newPasswordVerified = await this.verifyNewPassword(newPassword, typed);
      if (!newPasswordVerified) {
        return;
      }

      // 4. Build a PasswordInputResult object
      const passwordInputResult: PasswordInputResult = {
        newPassword,
        kdfConfig: this.kdfConfig,
        salt,
        newPasswordHint,
      };

      // Keykeeper: whether the breach check was made, for the page that saves
      // the password: once it's saved, this device keeps it, and asks again at
      // its next unlock when it wasn't (KeykeeperMasterPasswordRecheck). A
      // password that isn't saved leaves what was kept as it was.
      passwordInputResult.keykeeperBreachUnchecked = this.keykeeperBreachUnchecked;

      if (
        this.flow === InputPasswordFlow.ChangePassword ||
        this.flow === InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation
      ) {
        passwordInputResult.currentPassword = currentPassword;
      }

      if (this.flow === InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation) {
        passwordInputResult.rotateUserKey = this.formGroup.controls.rotateUserKey?.value;
      }

      // 5. Emit and return PasswordInputResult object
      this.onPasswordFormSubmit.emit(passwordInputResult);
      return passwordInputResult;
    } catch (e) {
      this.validationService.showError(e);
    } finally {
      this.keykeeperSubmitting = false;
      this.isSubmitting.emit(false);
      this.cdr.markForCheck();
    }
  };

  /**
   * We cannot mark the `userId` or `email` `@Input`s as required because some flows
   * require them, and some do not. This method enforces that:
   * - Certain flows MUST have a `userId` and/or `email` passed down
   * - Certain flows must NOT have a `userId` and/or `email` passed down
   */
  private verifyFlow() {
    /** UserId checks */

    // These flows require that an active account userId must NOT be passed down
    if (
      this.flow === InputPasswordFlow.SetInitialPasswordAccountRegistration ||
      this.flow === InputPasswordFlow.ChangePasswordDelegation ||
      // Keykeeper: nobody is signed in at the end of a recovery.
      this.flow === InputPasswordFlow.KeykeeperRecovery
    ) {
      if (this.userId) {
        throw new Error("There should be no active account userId passed down in a this flow.");
      }
    }

    // All other flows require that an active account userId MUST be passed down
    if (
      this.flow !== InputPasswordFlow.SetInitialPasswordAccountRegistration &&
      this.flow !== InputPasswordFlow.ChangePasswordDelegation &&
      this.flow !== InputPasswordFlow.KeykeeperRecovery
    ) {
      if (!this.userId) {
        throw new Error("This flow requires that an active account userId be passed down.");
      }
    }

    /** Email checks */

    // This flow requires that an email must NOT be passed down
    if (this.flow === InputPasswordFlow.ChangePasswordDelegation) {
      if (this.email) {
        throw new Error("There should be no email passed down in this flow.");
      }
    }

    // All other flows require that an email MUST be passed down
    if (this.flow !== InputPasswordFlow.ChangePasswordDelegation) {
      if (!this.email) {
        throw new Error("This flow requires that an email be passed down.");
      }
    }
  }

  private async handleChangePasswordDelegationFlow(
    newPassword: string,
    typed: string,
  ): Promise<PasswordInputResult | undefined> {
    // Keykeeper: someone else's master password is checked the same way, and
    // only once the service answers: there's no next unlock on this device to
    // ask again at (DESIGN.md, "Master password rules (D47.3)").
    const newPasswordVerified = await this.verifyNewPassword(newPassword, typed, true);
    if (!newPasswordVerified) {
      return;
    }

    const passwordInputResult: PasswordInputResult = {
      newPassword,
    };

    this.onPasswordFormSubmit.emit(passwordInputResult);
    return passwordInputResult;
  }

  /**
   * Returns `true` if the new password is not weak or breached and it passes
   * any enforced org policy options, `false` otherwise
   *
   * Keykeeper: the master password rules (DESIGN.md, "Master password rules
   * (D47.3)") replace upstream's dialogs that let someone keep a weak or an
   * exposed password: a weak one never gets here (the new password's
   * validator, `keykeeperRules`), and one in a list of leaked passwords is
   * refused here, under the field. The organization's policy still applies on
   * top (R8), first, so nothing is asked for a password it refuses.
   */
  private async verifyNewPassword(
    newPassword: string,
    typed: string,
    mustBeChecked = false,
  ): Promise<boolean> {
    // Check if password meets org policy requirements
    if (
      this.masterPasswordPolicyOptions != null &&
      !this.policyService.evaluateMasterPassword(
        this.passwordStrengthScore,
        newPassword,
        this.masterPasswordPolicyOptions,
      )
    ) {
      this.toastService.showToast({
        variant: "error",
        title: this.i18nService.t("errorOccurred"),
        message: this.i18nService.t("masterPasswordPolicyRequirementsNotMet"),
      });

      return false;
    }

    // Keykeeper: always asked, never a box to untick. A password in a list is
    // refused; when the service can't be reached within 10 seconds (offline,
    // blocked, or too slow), it's taken, and asked about again at the next
    // unlock (submit, KeykeeperMasterPasswordRecheck).
    this.keykeeperBreachUnchecked = false;
    let leaked: boolean;
    let unchecked = false;
    try {
      leaked = (await this.auditService.passwordLeaked(newPassword)) > 0;
    } catch {
      unchecked = true;
      leaked = false;
    }
    // Keykeeper: the fields changed while the service was asked: this answer
    // is about a password nobody sees now, so it's let go, and so is the submit.
    if (this.keykeeperTyped() !== typed) {
      return false;
    }
    // Whose password it is may have changed meanwhile too (a sign-up's name
    // that arrived late): the rules again, for the account as it is now, and
    // nothing is emitted for a password they no longer take.
    this.formGroup.controls.newPassword.updateValueAndValidity({ emitEvent: false });
    if (this.formGroup.invalid) {
      this.formGroup.controls.newPassword.markAsTouched();
      this.cdr.markForCheck();
      return false;
    }
    const refuse = (key: string, transient = false) => {
      const control = this.formGroup.controls.newPassword;
      control.setErrors({
        ...(control.errors ?? {}),
        keykeeperMasterPassword: { message: this.i18nService.t(key), transient },
      });
      control.markAsTouched();
      this.cdr.markForCheck();
    };
    if (leaked) {
      refuse(MASTER_PASSWORD_MESSAGE_KEYS.leaked);
      return false;
    }
    if (unchecked && mustBeChecked) {
      refuse("keykeeperMasterPasswordCheckUnavailable", true);
      return false;
    }
    this.keykeeperBreachUnchecked = unchecked;

    return true;
  }

  protected async rotateUserKeyClicked() {
    const rotateUserKeyCtrl = this.formGroup.controls.rotateUserKey;

    const rotateUserKey = rotateUserKeyCtrl?.value;

    if (rotateUserKey) {
      if (!this.userId) {
        throw new Error("userId not passed down");
      }

      const ciphers = await this.cipherService.getAllDecrypted(this.userId);

      let hasOldAttachments = false;

      if (ciphers != null) {
        for (let i = 0; i < ciphers.length; i++) {
          if (ciphers[i].organizationId == null && ciphers[i].hasOldAttachments) {
            hasOldAttachments = true;
            break;
          }
        }
      }

      if (hasOldAttachments) {
        const learnMore = await this.dialogService.openSimpleDialog({
          title: { key: "warning" },
          content: { key: "oldAttachmentsNeedFixDesc" },
          acceptButtonText: { key: "learnMore" },
          cancelButtonText: { key: "close" },
          type: "warning",
        });

        if (learnMore) {
          this.platformUtilsService.launchUri(
            "https://bitwarden.com/help/attachments/#add-storage-space",
          );
        }

        rotateUserKeyCtrl.setValue(false);
        return;
      }

      const result = await this.dialogService.openSimpleDialog({
        title: { key: "rotateEncKeyTitle" },
        content:
          this.i18nService.t("updateEncryptionKeyWarning") +
          " " +
          this.i18nService.t("updateEncryptionKeyAccountExportWarning") +
          " " +
          this.i18nService.t("rotateEncKeyConfirmation"),
        type: "warning",
      });

      if (!result) {
        rotateUserKeyCtrl.setValue(false);
      }
    }
  }

  protected getPasswordStrengthScore(score: PasswordStrengthScore) {
    this.passwordStrengthScore = score;
  }

  protected generatePassword() {
    // Keykeeper: the same suggestion as "Suggest one", which the master
    // password rules take, not one from the generator's settings, which they
    // might not (DESIGN.md, "Master password rules (D47.3)").
    this.keykeeperSuggest();
  }

  protected copy() {
    const value = this.formGroup.value.newPassword;
    if (value == null) {
      return;
    }

    this.platformUtilsService.copyToClipboard(value, { window: window });
    this.toastService.showToast({
      variant: "info",
      title: "",
      message: this.i18nService.t("valueCopied", this.i18nService.t("password")),
    });
  }
}
