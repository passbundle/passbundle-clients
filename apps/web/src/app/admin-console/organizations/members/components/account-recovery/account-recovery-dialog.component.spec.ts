import { TestBed } from "@angular/core/testing";
import { FormBuilder } from "@angular/forms";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { OrganizationId } from "@bitwarden/common/types/guid";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";

import { KeykeeperMspApiService } from "../../../../../keykeeper/msp/msp-api.service";
import { OrganizationUserResetPasswordService } from "../../services/organization-user-reset-password/organization-user-reset-password.service";

import { AccountRecoveryDialogComponent } from "./account-recovery-dialog.component";

// Keykeeper: "Reset two-step login" for a member with none is offered only
// where the organization's rule requires it of them (DESIGN.md, "Has to set
// up two-step login").
describe("AccountRecoveryDialogComponent, Reset two-step login", () => {
  const organizationId = "org-id" as OrganizationId;
  const member = {
    id: "member-id",
    userId: "user-id",
    email: "erin@example.test",
    name: "Erin",
    role: "admin",
  };

  async function dialogFor(
    twoFactorEnabled: boolean,
    setting: unknown,
    options: { me?: string; type?: OrganizationUserType } = {},
  ) {
    const api = mock<KeykeeperMspApiService>();
    api.getOrgAdminTwoStep.mockImplementation(() =>
      setting instanceof Error ? Promise.reject(setting) : Promise.resolve(setting as any),
    );
    const accountService = mock<AccountService>();
    accountService.activeAccount$ = of(options.me ? ({ id: options.me } as any) : null);
    await TestBed.configureTestingModule({
      imports: [AccountRecoveryDialogComponent],
      providers: [
        FormBuilder,
        {
          provide: DIALOG_DATA,
          useValue: {
            name: "Erin",
            email: member.email,
            organizationUserId: member.id,
            userId: member.userId,
            organizationId,
            organizationUserType: options.type ?? OrganizationUserType.Admin,
            twoFactorEnabled,
          },
        },
        { provide: AccountService, useValue: accountService },
        { provide: DialogRef, useValue: mock<DialogRef>() },
        { provide: I18nService, useValue: mock<I18nService>() },
        { provide: PolicyService, useValue: mock<PolicyService>() },
        {
          provide: OrganizationUserResetPasswordService,
          useValue: mock<OrganizationUserResetPasswordService>(),
        },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: KeykeeperMspApiService, useValue: api },
      ],
    })
      .overrideComponent(AccountRecoveryDialogComponent, { set: { template: "" } })
      .compileComponents();
    const component = TestBed.createComponent(AccountRecoveryDialogComponent).componentInstance;
    await new Promise((resolve) => setTimeout(resolve));
    return { component: component as any, api };
  }

  afterEach(() => TestBed.resetTestingModule());

  it("is offered for a member with none whom the rule for admins covers", async () => {
    const { component } = await dialogFor(false, { required: true, notSetUp: [member], msp: null });
    expect(component.form.controls.resetTwoFactor.enabled).toBe(true);
    expect(component.coveredWithoutTwoStep()).toBe(true);
  });

  it("is offered for a member with none where it's required of everyone", async () => {
    const { component } = await dialogFor(false, {
      required: true,
      everyone: true,
      notSetUp: [],
      membersNotSetUp: [member],
      msp: null,
    });
    expect(component.form.controls.resetTwoFactor.enabled).toBe(true);
  });

  it("isn't offered for a member with none whom no rule covers", async () => {
    for (const setting of [
      { required: false, notSetUp: [member], msp: null },
      { required: true, notSetUp: [], membersNotSetUp: [member], msp: null },
      new Error("Organization not found"),
    ]) {
      const { component } = await dialogFor(false, setting);
      expect(component.form.controls.resetTwoFactor.enabled).toBe(false);
      expect(component.coveredWithoutTwoStep()).toBe(false);
      TestBed.resetTestingModule();
    }
  });

  it("isn't offered on your own membership while the rule covers you, whatever you have", async () => {
    for (const twoFactorEnabled of [true, false]) {
      const { component } = await dialogFor(
        twoFactorEnabled,
        { required: true, notSetUp: [], msp: null },
        { me: member.userId, type: OrganizationUserType.Owner },
      );
      expect(component.form.controls.resetTwoFactor.enabled).toBe(false);
      expect(component.ownWhileCovered()).toBe(true);
      TestBed.resetTestingModule();
    }
  });

  it("is offered on your own membership where no rule covers you, as before", async () => {
    const { component } = await dialogFor(
      true,
      { required: false, notSetUp: [], msp: null },
      { me: member.userId, type: OrganizationUserType.Owner },
    );
    expect(component.form.controls.resetTwoFactor.enabled).toBe(true);
    expect(component.ownWhileCovered()).toBe(false);
  });

  it("is offered as before for a member with two-step login, without asking", async () => {
    const { component, api } = await dialogFor(true, new Error("not asked"));
    expect(component.form.controls.resetTwoFactor.enabled).toBe(true);
    expect(api.getOrgAdminTwoStep).not.toHaveBeenCalled();
  });
});
