// Keykeeper: a change of master password that changes the encryption key too
// says what stopped it: the server's refusal in its words, or the new recovery
// code that wasn't saved (DESIGN.md, "A key change makes a new code"). Other
// changes keep upstream's message.

import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

// eslint-disable-next-line no-restricted-imports
import { LogoutService } from "@bitwarden/auth/common";
import { Account, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { KeykeeperKeyChangeStoppedError } from "@bitwarden/common/auth/keykeeper/new-sheet";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { AnonLayoutWrapperDataService, DialogService, ToastService } from "@bitwarden/components";

import { ChangePasswordComponent } from "./change-password.component";
import { ChangePasswordService } from "./change-password.service.abstraction";

const USER = "ana-user-id" as UserId;
const GOOD = "seven owls hum softly at dawn";

describe("ChangePasswordComponent, when a key change stops", () => {
  let changePassword: MockProxy<ChangePasswordService>;
  let toasts: { showToast: jest.Mock };
  let component: ChangePasswordComponent;

  beforeEach(() => {
    changePassword = mock<ChangePasswordService>();
    changePassword.shouldNavigateToRoot.mockReturnValue(false);
    toasts = { showToast: jest.fn() };
    TestBed.configureTestingModule({});
    component = TestBed.runInInjectionContext(
      () =>
        new ChangePasswordComponent(
          mock<AccountService>(),
          changePassword,
          { t: (key: string) => key } as unknown as I18nService,
          mock<InternalMasterPasswordServiceAbstraction>(),
          mock<AnonLayoutWrapperDataService>(),
          mock<OrganizationInviteService>(),
          toasts as unknown as ToastService,
          mock<DialogService>(),
          mock<LogService>(),
          mock<LogoutService>(),
          mock<Router>(),
        ),
    );
    component.userId = USER;
    component.activeAccount = { id: USER } as Account;
  });

  afterEach(() => TestBed.resetTestingModule());

  const submit = (rotateUserKey: boolean) =>
    component.handlePasswordFormSubmit({
      newPassword: GOOD,
      currentPassword: "the old master password",
      newPasswordHint: "",
      rotateUserKey,
    });

  it.each([
    [
      "the server's refusal",
      new ErrorResponse(
        { message: "This account is set to Strict, so it has no recovery code." },
        400,
      ),
      "This account is set to Strict, so it has no recovery code.",
    ],
    [
      "the new recovery code that wasn't saved",
      new Error("Your encryption key wasn't changed, because the new recovery code wasn't saved."),
      "Your encryption key wasn't changed, because the new recovery code wasn't saved.",
    ],
  ])("says %s in its words", async (_, error, said) => {
    changePassword.changePasswordAndRotateUserKey.mockRejectedValue(error);
    await submit(true);
    expect(toasts.showToast).toHaveBeenCalledWith({ variant: "error", message: said });
  });

  // Review RW-R8: closing the new code's sheet stops both changes; the page
  // says the master password wasn't changed either.
  it("says the master password wasn't changed either when the new code's sheet is closed", async () => {
    changePassword.changePasswordAndRotateUserKey.mockRejectedValue(
      new KeykeeperKeyChangeStoppedError(
        "Your encryption key wasn't changed, because the new recovery code wasn't saved.",
      ),
    );

    await submit(true);

    expect(toasts.showToast).toHaveBeenCalledWith({
      variant: "error",
      message:
        "Your encryption key wasn't changed, because the new recovery code wasn't saved. keykeeperKeyChangeMasterPasswordNotChanged",
    });
  });

  it("keeps upstream's message for a change without a key change", async () => {
    changePassword.changePassword.mockRejectedValue(new Error("the server said no"));
    await submit(false);
    expect(toasts.showToast).toHaveBeenCalledWith({ variant: "error", message: "errorOccurred" });
  });
});
