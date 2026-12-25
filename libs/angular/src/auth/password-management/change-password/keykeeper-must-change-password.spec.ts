// Keykeeper: after "This wasn't me", the change password page an unlock or a
// sign-in with the master password goes to says why it asks (DESIGN.md,
// "Sign-in history and 'This wasn't me'"), in place of upstream's line about
// an organization's rules.

import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import { LogoutService } from "@bitwarden/auth/common";
import { KeykeeperMustChangePassword } from "@bitwarden/common/auth/keykeeper/must-change-password";
import { ForceSetPasswordReason } from "@bitwarden/common/auth/models/domain/force-set-password-reason";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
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

describe("ChangePasswordComponent, after This wasn't me", () => {
  let masterPasswordService: MockProxy<InternalMasterPasswordServiceAbstraction>;
  let anonLayout: MockProxy<AnonLayoutWrapperDataService>;
  let mustChange: MockProxy<KeykeeperMustChangePassword>;

  async function open(reason: ForceSetPasswordReason, marked: boolean) {
    masterPasswordService = mock<InternalMasterPasswordServiceAbstraction>();
    masterPasswordService.forceSetPasswordReason$.mockReturnValue(of(reason));
    anonLayout = mock<AnonLayoutWrapperDataService>();
    mustChange = mock<KeykeeperMustChangePassword>();
    mustChange.marked$.mockReturnValue(of(marked));
    const changePassword = mock<ChangePasswordService>();
    changePassword.resolveMasterPasswordPolicyOptions.mockResolvedValue(undefined);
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
          mock<ToastService>(),
          mock<DialogService>(),
          mock<LogService>(),
          mock<LogoutService>(),
          { events: of() } as unknown as Router,
        ),
    );
    await component.ngOnInit();
    return component;
  }

  afterEach(() => TestBed.resetTestingModule());

  it("says why it asks when the account was marked", async () => {
    await open(ForceSetPasswordReason.WeakMasterPassword, true);

    expect(mustChange.marked$).toHaveBeenCalledWith(USER);
    expect(anonLayout.setAnonLayoutWrapperData).toHaveBeenCalledWith(
      expect.objectContaining({
        pageTitle: { key: "updateMasterPassword" },
        pageSubtitle: { key: "keykeeperMustChangePasswordLine" },
      }),
    );
    expect(MESSAGES.keykeeperMustChangePasswordLine.message).toBe(
      `Someone used "This wasn't me" for this account, so set a new master password before you go on.`,
    );
  });

  it("keeps upstream's line for a master password that doesn't meet the rules", async () => {
    await open(ForceSetPasswordReason.WeakMasterPassword, false);

    expect(anonLayout.setAnonLayoutWrapperData).toHaveBeenCalledWith(
      expect.objectContaining({ pageSubtitle: { key: "updateMasterPasswordSubtitle" } }),
    );
  });

  it("changes nothing on a page it wasn't sent to", async () => {
    await open(ForceSetPasswordReason.None, true);

    expect(anonLayout.setAnonLayoutWrapperData).not.toHaveBeenCalled();
  });
});
