// Keykeeper: the page someone goes to when their organization recovered their
// account (DESIGN.md, "Someone recovered chooses their own"): what happened,
// and a change that takes the master password they were given, as any other.

import { TestBed } from "@angular/core/testing";
import { NavigationEnd, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of, Subject } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import { PasswordInputResult } from "@bitwarden/auth/angular";
// eslint-disable-next-line no-restricted-imports
import { LogoutService } from "@bitwarden/auth/common";
import { KeykeeperMustChangePassword } from "@bitwarden/common/auth/keykeeper/must-change-password";
import { ForceSetPasswordReason } from "@bitwarden/common/auth/models/domain/force-set-password-reason";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { AnonLayoutWrapperDataService, DialogService, ToastService } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import { ChangePasswordComponent } from "./change-password.component";
import { ChangePasswordService } from "./change-password.service.abstraction";

const USER = "ana-user-id" as UserId;
const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;

describe("ChangePasswordComponent, with a master password their organization gave them", () => {
  let changePassword: MockProxy<ChangePasswordService>;
  let anonLayout: MockProxy<AnonLayoutWrapperDataService>;
  let toast: MockProxy<ToastService>;
  let logout: MockProxy<LogoutService>;
  let events: Subject<unknown>;

  async function open(reason = ForceSetPasswordReason.AdminForcePasswordReset) {
    const masterPasswordService = mock<InternalMasterPasswordServiceAbstraction>();
    masterPasswordService.forceSetPasswordReason$.mockReturnValue(of(reason));
    anonLayout = mock<AnonLayoutWrapperDataService>();
    toast = mock<ToastService>();
    logout = mock<LogoutService>();
    events = new Subject();
    const mustChange = mock<KeykeeperMustChangePassword>();
    mustChange.marked$.mockReturnValue(of(true));
    changePassword = mock<ChangePasswordService>();
    changePassword.resolveMasterPasswordPolicyOptions.mockResolvedValue({ minLength: 16 } as any);
    TestBed.configureTestingModule({
      providers: [{ provide: KeykeeperMustChangePassword, useValue: mustChange }],
    });
    const component = TestBed.runInInjectionContext(
      () =>
        new ChangePasswordComponent(
          mockAccountServiceWith(USER),
          changePassword,
          { t: (key: string) => key } as unknown as I18nService,
          masterPasswordService,
          anonLayout,
          mock<OrganizationInviteService>(),
          toast,
          mock<DialogService>(),
          mock<LogService>(),
          logout,
          { events } as unknown as Router,
        ),
    );
    await component.ngOnInit();
    return component;
  }

  const typed = { currentPassword: "the one given", newPassword: "her own" } as PasswordInputResult;

  afterEach(() => TestBed.resetTestingModule());

  it("says what happened and what to type, with the organization's rules and a way to sign out", async () => {
    const component = await open();

    expect(anonLayout.setAnonLayoutWrapperData).toHaveBeenCalledWith(
      expect.objectContaining({
        pageTitle: { key: "keykeeperChooseOwnPasswordTitle" },
        pageSubtitle: { key: "keykeeperChooseOwnPasswordLine" },
      }),
    );
    expect(MESSAGES.keykeeperChooseOwnPasswordTitle.message).toBe(
      "Choose your own master password",
    );
    expect(MESSAGES.keykeeperChooseOwnPasswordLine.message).toContain(
      "someone there knows the master password you were given",
    );
    expect(component.masterPasswordPolicyOptions).toEqual({ minLength: 16 });
    expect((component as any).secondaryButtonText()).toEqual({ key: "logOut" });
  });

  it("still says it to someone who tries to go elsewhere and is sent back", async () => {
    await open();
    const said = anonLayout.setAnonLayoutWrapperData.mock.calls[0][0];
    anonLayout.setAnonLayoutWrapperData.mockClear();

    // The layout has cleared it by now.
    events.next(new NavigationEnd(2, "/vault", "/change-password"));

    expect(anonLayout.setAnonLayoutWrapperData.mock.calls).toEqual([[said]]);
  });

  it("sends the one they were given with the new one, never the new one alone", async () => {
    const component = await open();

    await component.handlePasswordFormSubmit(typed);

    expect(changePassword.changePassword).toHaveBeenCalledWith(typed, USER);
    expect(changePassword.changePasswordForAccountRecovery).not.toHaveBeenCalled();
    expect(logout.logout).toHaveBeenCalledWith(USER, "passwordChanged");
  });

  it("says why the server refused it, and stays", async () => {
    const component = await open();
    const refusal = "That's the master password you were given. Choose a different one.";
    changePassword.changePassword.mockRejectedValue(new ErrorResponse({ message: refusal }, 400));

    await component.handlePasswordFormSubmit(typed);

    expect(toast.showToast).toHaveBeenCalledWith({ variant: "error", message: refusal });
    expect(logout.logout).not.toHaveBeenCalled();
  });
});
