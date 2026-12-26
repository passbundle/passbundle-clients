// Keykeeper: "We can't reset it" stood beside the new master password of
// someone whose company can (DESIGN.md, "Master password rules (D47.3)").

import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

// eslint-disable-next-line no-restricted-imports
import { LogoutService } from "@bitwarden/auth/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import { ForceSetPasswordReason } from "@bitwarden/common/auth/models/domain/force-set-password-reason";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { AnonLayoutWrapperDataService, DialogService, ToastService } from "@bitwarden/components";

import { ChangePasswordComponent } from "./change-password.component";
import { ChangePasswordService } from "./change-password.service.abstraction";

const USER = "mia-user-id" as UserId;
const COVERS = {
  status: OrganizationUserStatusType.Confirmed,
  useResetPassword: true,
  resetPasswordEnrolled: true,
};

describe("ChangePasswordComponent, for someone whose company can reset it", () => {
  async function covered(organizations: object[] | null) {
    const masterPasswordService = mock<InternalMasterPasswordServiceAbstraction>();
    masterPasswordService.forceSetPasswordReason$.mockReturnValue(of(ForceSetPasswordReason.None));
    const changePassword = mock<ChangePasswordService>();
    changePassword.resolveMasterPasswordPolicyOptions.mockResolvedValue(undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers:
        organizations == null
          ? []
          : [
              {
                provide: OrganizationService,
                useValue: { organizations$: () => of(organizations) },
              },
            ],
    });
    const component = TestBed.runInInjectionContext(
      () =>
        new ChangePasswordComponent(
          mockAccountServiceWith(USER),
          changePassword,
          { t: (key: string) => key } as unknown as I18nService,
          masterPasswordService,
          mock<AnonLayoutWrapperDataService>(),
          mock<OrganizationInviteService>(),
          mock<ToastService>(),
          mock<DialogService>(),
          mock<LogService>(),
          mock<LogoutService>(),
          mock<Router>(),
        ),
    );
    await component.ngOnInit();
    return component["keykeeperOrganizationResets"];
  }

  it("tells the guide where one of their companies covers them", async () => {
    expect(await covered([{ ...COVERS, resetPasswordEnrolled: false }, COVERS])).toBe(true);
  });

  it("leaves the guide as it was where none does, or this device doesn't know", async () => {
    expect(await covered(null)).toBe(false);
    expect(await covered([])).toBe(false);
    for (const missing of [
      { resetPasswordEnrolled: false },
      { useResetPassword: false },
      { status: OrganizationUserStatusType.Accepted },
    ]) {
      expect(await covered([{ ...COVERS, ...missing }])).toBe(false);
    }
  });
});
