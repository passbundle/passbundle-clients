import { CommonModule } from "@angular/common";
import { Component, DestroyRef, inject, Input, OnInit, output } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router } from "@angular/router";
import { filter, firstValueFrom } from "rxjs";

import { LockIcon } from "@bitwarden/assets/svg";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  InputPasswordComponent,
  InputPasswordFlow,
  PasswordInputResult,
} from "@bitwarden/auth/angular";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { LogoutService } from "@bitwarden/auth/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { Account, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { KeykeeperMustChangePassword } from "@bitwarden/common/auth/keykeeper/must-change-password";
import {
  KeykeeperKeyChangeStoppedError,
  KeykeeperNewSheetNotSavedError,
  keykeeperNewSheetSurelyNotSaved,
} from "@bitwarden/common/auth/keykeeper/new-sheet";
import { companyCouldReset } from "@bitwarden/common/auth/keykeeper/signed-out";
import { ForceSetPasswordReason } from "@bitwarden/common/auth/models/domain/force-set-password-reason";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { UserId } from "@bitwarden/common/types/guid";
import {
  AnonLayoutWrapperData,
  AnonLayoutWrapperDataService,
  CalloutComponent,
  DialogService,
  IconModule,
  ToastService,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import {
  ChangePasswordService,
  InvalidCurrentPasswordError,
} from "./change-password.service.abstraction";

/**
 * The `ChangePasswordComponent` makes use of the `InputPasswordComponent` by passing in one of the following flows:
 * - {@link InputPasswordFlow.ChangePassword}
 * - {@link InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation} (when `ChangePasswordComponent` is
 *    embedded in the `PasswordSettingsComponent`)
 *
 * Both of these flows include showing the current password field to the user.
 */
// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "auth-change-password",
  templateUrl: "change-password.component.html",
  imports: [CalloutComponent, CommonModule, IconModule, InputPasswordComponent, I18nPipe],
})
export class ChangePasswordComponent implements OnInit {
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() inputPasswordFlow: InputPasswordFlow = InputPasswordFlow.ChangePassword;

  passwordChanged = output<void>();

  activeAccount: Account | null = null;
  email?: string;
  userId?: UserId;
  masterPasswordPolicyOptions?: MasterPasswordPolicyOptions;
  initializing = true;
  submitting = false;
  formPromise?: Promise<any>;
  forceSetPasswordReason: ForceSetPasswordReason = ForceSetPasswordReason.None;

  protected readonly ForceSetPasswordReason = ForceSetPasswordReason;
  // Keykeeper: the breach check's result, kept once the password is saved.
  private readonly keykeeperRecheck = inject(KeykeeperMasterPasswordRecheck, { optional: true });
  // Keykeeper: after "This wasn't me", the page says why it asks (DESIGN.md,
  // "Sign-in history and 'This wasn't me'").
  private readonly keykeeperMustChangePassword = inject(KeykeeperMustChangePassword, {
    optional: true,
  });

  // Keykeeper: whether one of their organizations could reset it, so the guide
  // says only that PassBundle can't, as on the page someone joins on.
  protected keykeeperOrganizationResets = false;
  private readonly keykeeperOrganizations = inject(OrganizationService, { optional: true });

  /** False too where this device doesn't know their organizations. */
  private async keykeeperCovered(userId: UserId): Promise<boolean> {
    const organizations =
      this.keykeeperOrganizations == null
        ? []
        : await firstValueFrom(this.keykeeperOrganizations.organizations$(userId));
    return companyCouldReset(organizations);
  }

  /**
   * Keykeeper: the server has the new master password: this device keeps
   * whether its breach check was made, for it and not the old one
   * (KeykeeperMasterPasswordRecheck). A change that failed leaves what was
   * kept as it was. Never stops what follows.
   */
  private async keykeeperCommitted(userId: UserId, passwordInputResult: PasswordInputResult) {
    try {
      await this.keykeeperRecheck?.committed(
        userId,
        passwordInputResult.keykeeperBreachUnchecked === true,
      );
    } catch (e) {
      this.logService.error("Keykeeper: couldn't keep the master password's check", e);
    }
  }

  private readonly keykeeperDestroyRef = inject(DestroyRef);

  /**
   * Keykeeper: what the page says above the form. The layout around it clears that at every
   * navigation, also one that ends on this page again: someone who tries to go to their vault is
   * sent back here, and still has to read why.
   */
  private keykeeperSay(why: Partial<AnonLayoutWrapperData>) {
    this.anonLayoutWrapperDataService.setAnonLayoutWrapperData(why);
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.keykeeperDestroyRef),
      )
      .subscribe(() => this.anonLayoutWrapperDataService.setAnonLayoutWrapperData(why));
  }

  constructor(
    private accountService: AccountService,
    private changePasswordService: ChangePasswordService,
    private i18nService: I18nService,
    private masterPasswordService: InternalMasterPasswordServiceAbstraction,
    private anonLayoutWrapperDataService: AnonLayoutWrapperDataService,
    private organizationInviteService: OrganizationInviteService,
    private toastService: ToastService,
    private dialogService: DialogService,
    private logService: LogService,
    private logoutService: LogoutService,
    private router: Router,
  ) {}

  async ngOnInit() {
    this.activeAccount = await firstValueFrom(this.accountService.activeAccount$);

    if (!this.activeAccount) {
      throw new Error("No active active account found while trying to change passwords.");
    }

    this.userId = this.activeAccount.id;
    this.email = this.activeAccount.email;

    if (!this.userId) {
      throw new Error("userId not found");
    }

    this.masterPasswordPolicyOptions =
      await this.changePasswordService.resolveMasterPasswordPolicyOptions(this.userId);

    this.keykeeperOrganizationResets = await this.keykeeperCovered(this.userId);

    this.forceSetPasswordReason = await firstValueFrom(
      this.masterPasswordService.forceSetPasswordReason$(this.userId),
    );

    if (this.forceSetPasswordReason === ForceSetPasswordReason.AdminForcePasswordReset) {
      this.keykeeperSay({
        pageIcon: LockIcon,
        // Keykeeper: what happened and why it asks (DESIGN.md, "Someone
        // recovered chooses their own").
        pageTitle: { key: "keykeeperChooseOwnPasswordTitle" },
        pageSubtitle: { key: "keykeeperChooseOwnPasswordLine" },
        maxWidth: "lg",
      });
    } else if (this.forceSetPasswordReason === ForceSetPasswordReason.WeakMasterPassword) {
      // Keykeeper: an account "This wasn't me" marked comes here by this path
      // (KeykeeperMustChangePassword), and the page says so in place of the
      // organization's rules.
      const keykeeperNotMe =
        this.keykeeperMustChangePassword != null &&
        (await firstValueFrom(this.keykeeperMustChangePassword.marked$(this.userId)));
      this.keykeeperSay({
        pageIcon: LockIcon,
        pageTitle: { key: "updateMasterPassword" },
        pageSubtitle: {
          key: keykeeperNotMe ? "keykeeperMustChangePasswordLine" : "updateMasterPasswordSubtitle",
        },
        maxWidth: "lg",
      });
    }

    this.initializing = false;
  }

  async logOut() {
    const confirmed = await this.dialogService.openSimpleDialog({
      title: { key: "logOut" },
      content: { key: "logOutConfirmation" },
      acceptButtonText: { key: "logOut" },
      type: "warning",
    });

    if (confirmed && this.userId != null) {
      await this.organizationInviteService.clearOrganizationInvite();

      if (this.changePasswordService.clearDeeplinkState) {
        await this.changePasswordService.clearDeeplinkState();
      }

      await this.logoutService.logout(this.userId, "userInitiated");
    }
  }

  async handlePasswordFormSubmit(passwordInputResult: PasswordInputResult) {
    this.submitting = true;

    try {
      // Handle change password with user key rotation
      if (passwordInputResult.rotateUserKey) {
        if (this.activeAccount == null) {
          throw new Error("activeAccount not found");
        }

        await this.changePasswordService.changePasswordAndRotateUserKey(
          passwordInputResult,
          this.activeAccount,
        );
        await this.keykeeperCommitted(this.activeAccount.id, passwordInputResult);
        this.passwordChanged.emit();
      } else {
        if (!this.userId) {
          throw new Error("userId not found");
        }

        // Handle any of these cases:
        // - a normal change password (with no key rotation), or
        // - a user who has ForceSetPasswordReason.WeakMasterPassword (i.e. their password does not meet org policy requirements)
        // Keykeeper: or account recovery's follow-up, where upstream sends the new one by itself. Our server
        // takes it as any other change, with the one they were given, so a session alone can't choose it.
        await this.changePasswordService.changePassword(passwordInputResult, this.userId);
        await this.keykeeperCommitted(this.userId, passwordInputResult);

        this.toastService.showToast({
          variant: "success",
          message: this.i18nService.t("masterPasswordChanged"),
        });

        this.passwordChanged.emit();

        // TODO: investigate refactoring logout and follow-up routing in https://bitwarden.atlassian.net/browse/PM-32660
        await this.logoutService.logout(this.userId, "passwordChanged");

        const shouldNavigateToRoot = this.changePasswordService.shouldNavigateToRoot();
        if (shouldNavigateToRoot) {
          // navigate to root so redirect guard can properly route next active user (account switching) or null user to correct page
          await this.router.navigate(["/"]);
        }

        // Close the popout if we are in a browser extension popout.
        this.changePasswordService.closeBrowserExtensionPopout?.();
      }
    } catch (error) {
      this.logService.error(error);

      if (error instanceof InvalidCurrentPasswordError) {
        this.toastService.showToast({
          variant: "error",
          message: this.i18nService.t("invalidMasterPassword"),
        });
      } else {
        this.toastService.showToast({
          variant: "error",
          // Keykeeper: a key change says what stopped it: the server's refusal
          // in its words, or a new recovery code that wasn't saved (DESIGN.md,
          // "A key change makes a new code"). Closing the new code's sheet
          // stops the master password's change too, which this page says.
          // The server refusing it after the new code's sheet stops the
          // master password's change too, in the same request (review RW-R8).
          message: passwordInputResult.rotateUserKey
            ? error instanceof KeykeeperKeyChangeStoppedError ||
              (error instanceof KeykeeperNewSheetNotSavedError &&
                keykeeperNewSheetSurelyNotSaved(error.reason, true))
              ? `${plainErrorMessage(error)} ${this.i18nService.t("keykeeperKeyChangeMasterPasswordNotChanged")}`
              : plainErrorMessage(error)
            : // Keykeeper: someone who can't go on without it reads why it was refused.
              this.forceSetPasswordReason === ForceSetPasswordReason.AdminForcePasswordReset
              ? plainErrorMessage(error)
              : this.i18nService.t("errorOccurred"),
        });
      }
    } finally {
      this.submitting = false;
    }
  }

  /**
   * Shows the logout button in the case of admin force reset password or weak password upon login.
   */
  protected secondaryButtonText(): { key: string } | undefined {
    return this.forceSetPasswordReason === ForceSetPasswordReason.AdminForcePasswordReset ||
      this.forceSetPasswordReason === ForceSetPasswordReason.WeakMasterPassword
      ? { key: "logOut" }
      : undefined;
  }
}
