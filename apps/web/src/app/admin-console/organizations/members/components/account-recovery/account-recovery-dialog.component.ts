import { AsyncPipe, NgIf } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  Inject,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom, map, of, switchMap } from "rxjs";

import { InputPasswordComponent, InputPasswordFlow } from "@bitwarden/auth/angular";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { OrganizationUserType, PolicyType } from "@bitwarden/common/admin-console/enums";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { OrganizationId } from "@bitwarden/common/types/guid";
import {
  AsyncActionsModule,
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  DIALOG_DATA,
  DialogConfig,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  ToastService,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { KeykeeperMspApiService } from "../../../../../keykeeper/msp/msp-api.service";
import { OrganizationUserResetPasswordService } from "../../services/organization-user-reset-password/organization-user-reset-password.service";

/**
 * Encapsulates a few key data inputs needed to initiate an account recovery
 * process for the organization user in question.
 */
export type AccountRecoveryDialogData = {
  /**
   * The organization user's full name
   */
  name: string;

  /**
   * The organization user's email address
   */
  email: string;

  /**
   * The `organizationUserId` for the user
   */
  organizationUserId: string;

  /**
   * Keykeeper: the member's own user id, which Recover account checks the
   * server's details against.
   */
  userId?: string | null;

  /**
   * The organization's `organizationId`
   */
  organizationId: OrganizationId;

  /**
   * The organization user's role type, used to determine policy exemption
   */
  organizationUserType: OrganizationUserType;

  /**
   * Whether the organization user currently has two-step login enabled.
   * Used to disable the reset two-step login option when not applicable.
   */
  twoFactorEnabled: boolean;
};

export const AccountRecoveryDialogResultType = {
  Ok: "ok",
} as const;

export type AccountRecoveryDialogResultType =
  (typeof AccountRecoveryDialogResultType)[keyof typeof AccountRecoveryDialogResultType];

/**
 * Account recovery dialog used to selectively reset an organization user's
 * master password, two-step login, or both.
 */
@Component({
  standalone: true,
  selector: "app-account-recovery-dialog",
  templateUrl: "account-recovery-dialog.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncActionsModule,
    AsyncPipe,
    ButtonModule,
    CalloutModule,
    CheckboxModule,
    DialogModule,
    FormFieldModule,
    NgIf,
    ReactiveFormsModule,
    I18nPipe,
    InputPasswordComponent,
  ],
})
export class AccountRecoveryDialogComponent {
  protected readonly inputPasswordComponent = viewChild(InputPasswordComponent);

  /** True when the target user is exempt from policies (Admin or Owner role). */
  private readonly targetUserExemptFromPolicies =
    this.dialogData.organizationUserType === OrganizationUserType.Owner ||
    this.dialogData.organizationUserType === OrganizationUserType.Admin;

  readonly masterPasswordPolicyOptions$ = this.targetUserExemptFromPolicies
    ? of(undefined)
    : this.accountService.activeAccount$.pipe(
        getUserId,
        switchMap((userId) =>
          this.policyService.policies$(userId).pipe(
            map((policies) =>
              policies.filter(
                (p) =>
                  p.type === PolicyType.MasterPassword &&
                  p.enabled &&
                  p.organizationId === this.dialogData.organizationId,
              ),
            ),
            switchMap((policies) =>
              this.policyService.masterPasswordPolicyOptions$(userId, policies),
            ),
          ),
        ),
      );

  /** True when the org has the Require Two-Step Login policy enabled and the target user is subject to it. */
  readonly twoFactorPolicyEnabled$ = this.targetUserExemptFromPolicies
    ? of(false)
    : this.accountService.activeAccount$.pipe(
        getUserId,
        switchMap((userId) => this.policyService.policies$(userId)),
        map((policies) =>
          policies.some(
            (p) =>
              p.type === PolicyType.TwoFactorAuthentication &&
              p.enabled &&
              p.organizationId === this.dialogData.organizationId,
          ),
        ),
      );

  readonly inputPasswordFlow = InputPasswordFlow.ChangePasswordDelegation;

  protected readonly form = this.formBuilder.group({
    resetMasterPassword: [true],
    resetTwoFactor: [{ value: false, disabled: !this.dialogData.twoFactorEnabled }],
  });

  /**
   * Keykeeper: the member has no two-step login, and the organization's rule
   * requires it of them. Resetting it then gives them 24 hours to sign in with
   * a code sent to their email and set it up, so it's offered (DESIGN.md,
   * "Has to set up two-step login"). Read from who the rule covers without a
   * method that counts, as the organization's settings page shows them.
   */
  protected readonly coveredWithoutTwoStep = signal(false);

  /**
   * Keykeeper: their own membership. Nobody recovers their own account here,
   * its master password or its two-step login (DESIGN.md, "Nobody recovers
   * their own account"): the dialog is shown with everything off and the
   * server's words for them, where to change a master password they know and
   * the ways back in that are really theirs. Null for anyone else's.
   */
  protected readonly ownRecovery = signal<string | null>(null);

  /** Keykeeper: for the window that says what comes next. */
  private readonly keykeeperDialogs = inject(DialogService);

  constructor(
    @Inject(DIALOG_DATA) protected readonly dialogData: AccountRecoveryDialogData,
    private readonly accountService: AccountService,
    private readonly dialogRef: DialogRef<AccountRecoveryDialogResultType>,
    private readonly formBuilder: FormBuilder,
    private readonly i18nService: I18nService,
    private readonly policyService: PolicyService,
    private readonly resetPasswordService: OrganizationUserResetPasswordService,
    private readonly toastService: ToastService,
    private readonly keykeeperApi: KeykeeperMspApiService,
  ) {
    void this.offerResetWhereTheRuleCovers();
  }

  /**
   * Keykeeper: nothing on your own membership; and "Reset two-step login"
   * offered where the rule covers a member with none.
   */
  private async offerResetWhereTheRuleCovers() {
    const me = (await firstValueFrom(this.accountService.activeAccount$))?.id;
    if (me != null && me === this.dialogData.userId) {
      this.form.disable();
      // The first words, until the server's name the ways back in that are
      // really yours.
      this.ownRecovery.set(this.i18nService.t("keykeeperOwnRecovery"));
      const words = await this.keykeeperApi.getOwnRecovery().catch((): null => null);
      if (words != null) {
        this.ownRecovery.set(words);
      }
      return;
    }
    if (this.dialogData.twoFactorEnabled) {
      return;
    }
    const setting = await this.keykeeperApi
      .getOrgAdminTwoStep(this.dialogData.organizationId)
      .catch((): null => null);
    if (setting == null) {
      return;
    }
    const id = this.dialogData.organizationUserId;
    const covered =
      (setting.required && setting.notSetUp.some((p) => p.id === id)) ||
      (setting.everyone === true && (setting.membersNotSetUp ?? []).some((p) => p.id === id));
    if (covered) {
      this.coveredWithoutTwoStep.set(true);
      this.form.controls.resetTwoFactor.enable();
    }
  }

  readonly handlePrimaryButtonClick = async () => {
    if (this.ownRecovery() != null) {
      return;
    }
    const { resetMasterPassword, resetTwoFactor } = this.form.value;
    let newPassword: string | undefined;

    if (resetMasterPassword) {
      const inputPasswordComponent = this.inputPasswordComponent();
      if (!inputPasswordComponent) {
        throw new Error("InputPasswordComponent is not initialized");
      }

      const passwordInputResult = await inputPasswordComponent.submit();
      if (!passwordInputResult) {
        return;
      }
      newPassword = passwordInputResult.newPassword;
    }

    const next = await this.resetPasswordService.recoverAccount({
      organizationUserId: this.dialogData.organizationUserId,
      userId: this.dialogData.userId,
      organizationId: this.dialogData.organizationId,
      resetMasterPassword: resetMasterPassword ?? false,
      resetTwoFactor: resetTwoFactor ?? false,
      newMasterPassword: newPassword,
      email: this.dialogData.email,
    });

    // Keykeeper: what the admin has to tell the person, in a window that stays
    // until it's read: with a new master password, what's left to do; with
    // only two-step login reset, what the person does next, as the server
    // says.
    await this.keykeeperDialogs.openSimpleDialog({
      title: { key: resetMasterPassword ? "keykeeperAccountRecovered" : "keykeeperTwoStepReset" },
      content: resetMasterPassword
        ? this.i18nService.t("keykeeperRecoverAccountDone")
        : (next ?? this.i18nService.t("recoverAccountSuccess")),
      acceptButtonText: { key: "ok" },
      cancelButtonText: null,
      type: "success",
    });

    await this.dialogRef.close(AccountRecoveryDialogResultType.Ok);
  };

  /**
   * Strongly typed helper to open an `AccountRecoveryDialogComponent`
   * @param dialogService Instance of the dialog service that will be used to open the dialog
   * @param dialogConfig Configuration for the dialog
   */
  static readonly open = (
    dialogService: DialogService,
    dialogConfig: DialogConfig<AccountRecoveryDialogData, AccountRecoveryDialogResultType>,
  ) => {
    return dialogService.open<AccountRecoveryDialogResultType, AccountRecoveryDialogData>(
      AccountRecoveryDialogComponent,
      dialogConfig,
    );
  };
}
