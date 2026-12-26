import { TestBed } from "@angular/core/testing";
import { FormBuilder } from "@angular/forms";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { OrganizationId } from "@bitwarden/common/types/guid";
import { DIALOG_DATA, DialogRef, DialogService, ToastService } from "@bitwarden/components";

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
    options: {
      me?: string;
      type?: OrganizationUserType;
      own?: string | Error;
      reset?: OrganizationUserResetPasswordService;
      dialogs?: DialogService;
    } = {},
  ) {
    const api = mock<KeykeeperMspApiService>();
    api.getOrgAdminTwoStep.mockImplementation(() =>
      setting instanceof Error ? Promise.reject(setting) : Promise.resolve(setting as any),
    );
    api.getOwnRecovery.mockImplementation(() =>
      options.own instanceof Error
        ? Promise.reject(options.own)
        : Promise.resolve(options.own ?? ""),
    );
    const i18n = mock<I18nService>();
    i18n.t.mockImplementation((key: string) => key);
    const accountService = mock<AccountService>();
    accountService.activeAccount$ = of(options.me ? ({ id: options.me } as any) : null);
    const dialogs = options.dialogs ?? mock<DialogService>();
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
        { provide: I18nService, useValue: i18n },
        { provide: PolicyService, useValue: mock<PolicyService>() },
        {
          provide: OrganizationUserResetPasswordService,
          useValue: options.reset ?? mock<OrganizationUserResetPasswordService>(),
        },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: DialogService, useValue: dialogs },
        { provide: KeykeeperMspApiService, useValue: api },
      ],
    })
      .overrideComponent(AccountRecoveryDialogComponent, { set: { template: "" } })
      // The dialog's own imports provide the real one, which the root's
      // doesn't reach past.
      .overrideProvider(DialogService, { useValue: dialogs })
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

  // Keykeeper: nobody recovers their own account (DESIGN.md, "Nobody
  // recovers their own account"): on your own membership everything is off,
  // with the server's words for you, whatever the rule or your two-step login.
  it("is off on your own membership, with the server's words for you", async () => {
    for (const [twoFactorEnabled, setting] of [
      [true, { required: true, notSetUp: [], msp: null }],
      [false, { required: false, notSetUp: [], msp: null }],
    ] as const) {
      const { component, api } = await dialogFor(twoFactorEnabled, setting, {
        me: member.userId,
        type: OrganizationUserType.Owner,
        own: "You can't recover your own account. If you know your master password, change it in Settings, Security. If you forgot it, use your recovery code.",
      });
      expect(component.form.disabled).toBe(true);
      expect(component.ownRecovery()).toBe(
        "You can't recover your own account. If you know your master password, change it in Settings, Security. If you forgot it, use your recovery code.",
      );
      expect(api.getOrgAdminTwoStep).not.toHaveBeenCalled();
      TestBed.resetTestingModule();
    }
  });

  it("says where to go on your own membership even when the server can't be asked", async () => {
    const { component } = await dialogFor(true, null, {
      me: member.userId,
      own: new Error("offline"),
    });
    expect(component.form.disabled).toBe(true);
    expect(component.ownRecovery()).toBe("keykeeperOwnRecovery");
  });

  it("sends nothing on your own membership", async () => {
    const reset = mock<OrganizationUserResetPasswordService>();
    const { component } = await dialogFor(true, null, { me: member.userId, own: "words", reset });
    await component.handlePrimaryButtonClick();
    expect(reset.recoverAccount).not.toHaveBeenCalled();
  });

  // Keykeeper: what the admin has to tell the person stays on screen until
  // it's read: the server's next step after only a two-step reset.
  it("says what comes next in a window that stays, after a two-step reset", async () => {
    const reset = mock<OrganizationUserResetPasswordService>();
    reset.recoverAccount.mockResolvedValue(
      "Theo signs in with a code sent to their email, then sets up two-step login again. They have 24 hours.",
    );
    const dialogs = mock<DialogService>();
    const { component } = await dialogFor(true, null, { reset, dialogs });
    component.form.controls.resetMasterPassword.setValue(false);
    component.form.controls.resetTwoFactor.setValue(true);
    await component.handlePrimaryButtonClick();
    expect(dialogs.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: { key: "keykeeperTwoStepReset" },
        content:
          "Theo signs in with a code sent to their email, then sets up two-step login again. They have 24 hours.",
        cancelButtonText: null,
      }),
    );
  });

  it("is offered as before for a member with two-step login, without asking", async () => {
    const { component, api } = await dialogFor(true, new Error("not asked"));
    expect(component.form.controls.resetTwoFactor.enabled).toBe(true);
    expect(api.getOrgAdminTwoStep).not.toHaveBeenCalled();
  });
});
