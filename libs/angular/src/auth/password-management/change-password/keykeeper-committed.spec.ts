// Keykeeper: whether a new master password's breach check was made is kept
// only once the server has the password (DESIGN.md, "Master password rules
// (D47.3)"): a change that fails leaves what was kept for the old one as it was.

import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

// eslint-disable-next-line no-restricted-imports
import { LogoutService } from "@bitwarden/auth/common";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { AnonLayoutWrapperDataService, DialogService, ToastService } from "@bitwarden/components";

import { ChangePasswordComponent } from "./change-password.component";
import { ChangePasswordService } from "./change-password.service.abstraction";

const USER = "ana-user-id" as UserId;
const GOOD = "seven owls hum softly at dawn";

describe("ChangePasswordComponent, keeping the breach check's result", () => {
  let changePassword: MockProxy<ChangePasswordService>;
  let recheck: MockProxy<KeykeeperMasterPasswordRecheck>;
  let component: ChangePasswordComponent;

  beforeEach(() => {
    changePassword = mock<ChangePasswordService>();
    changePassword.shouldNavigateToRoot.mockReturnValue(false);
    recheck = mock<KeykeeperMasterPasswordRecheck>();
    TestBed.configureTestingModule({
      providers: [{ provide: KeykeeperMasterPasswordRecheck, useValue: recheck }],
    });
    component = TestBed.runInInjectionContext(
      () =>
        new ChangePasswordComponent(
          mock<AccountService>(),
          changePassword,
          { t: (key: string) => key } as unknown as I18nService,
          mock<InternalMasterPasswordServiceAbstraction>(),
          mock<AnonLayoutWrapperDataService>(),
          mock<OrganizationInviteService>(),
          mock<ToastService>(),
          mock<DialogService>(),
          mock<LogService>(),
          mock<LogoutService>(),
          mock<Router>(),
        ),
    );
    component.userId = USER;
  });

  afterEach(() => TestBed.resetTestingModule());

  it.each([true, false])(
    "keeps it once the change is saved (unchecked: %s), and not before",
    async (unchecked) => {
      changePassword.changePassword.mockImplementation(async () => {
        expect(recheck.committed).not.toHaveBeenCalled();
      });
      await component.handlePasswordFormSubmit({
        newPassword: GOOD,
        currentPassword: "the old master password",
        keykeeperBreachUnchecked: unchecked,
      });
      expect(recheck.committed).toHaveBeenCalledWith(USER, unchecked);
    },
  );

  it("keeps nothing when the change fails", async () => {
    changePassword.changePassword.mockRejectedValue(new Error("the server said no"));
    await component.handlePasswordFormSubmit({
      newPassword: GOOD,
      currentPassword: "the old master password",
      keykeeperBreachUnchecked: true,
    });
    expect(recheck.committed).not.toHaveBeenCalled();
  });
});
