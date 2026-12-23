import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { UserNamePipe } from "@bitwarden/angular/pipes/user-name.pipe";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationManagementPreferencesService } from "@bitwarden/common/admin-console/abstractions/organization-management-preferences/organization-management-preferences.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { StateService } from "@bitwarden/common/platform/abstractions/state.service";
import { DialogService, ToastService } from "@bitwarden/components";
import { HybridKeyPair } from "@bitwarden/key-management";

import { EmergencyAccessService } from "../../emergency-access";

import {
  EmergencyAccessConfirmComponent,
  EmergencyAccessConfirmDialogResult,
} from "./confirm/emergency-access-confirm.component";
import { EmergencyAccessAddEditComponent } from "./emergency-access-add-edit.component";
import { EmergencyAccessComponent } from "./emergency-access.component";

// Keykeeper: legacy contacts are free (DESIGN.md, "Plans and billing").
// Upstream made the page read-only without Premium.
describe("EmergencyAccessComponent", () => {
  let component: EmergencyAccessComponent;
  let openSpy: jest.SpyInstance;
  let emergencyAccessService: ReturnType<typeof mock<EmergencyAccessService>>;
  let apiService: ReturnType<typeof mock<ApiService>>;
  let preferences: ReturnType<typeof mock<OrganizationManagementPreferencesService>>;
  let accountService: ReturnType<typeof mock<AccountService>>;

  beforeEach(() => {
    emergencyAccessService = mock<EmergencyAccessService>();
    apiService = mock<ApiService>();
    preferences = mock<OrganizationManagementPreferencesService>();
    accountService = mock<AccountService>();
    const configService = mock<ConfigService>();
    configService.getFeatureFlag$.mockReturnValue(of(false));
    const userNamePipe = mock<UserNamePipe>();
    userNamePipe.transform.mockReturnValue("Ana");

    TestBed.configureTestingModule({});
    component = TestBed.runInInjectionContext(
      () =>
        new EmergencyAccessComponent(
          emergencyAccessService,
          mock<I18nService>(),
          mock<PlatformUtilsService>(),
          mock<MessagingService>(),
          userNamePipe,
          mock<LogService>(),
          mock<StateService>(),
          mock<OrganizationService>(),
          mock<DialogService>(),
          preferences,
          mock<ToastService>(),
          apiService,
          accountService,
          configService,
        ),
    );
    openSpy = jest
      .spyOn(EmergencyAccessAddEditComponent, "open")
      .mockReturnValue({ closed: of(undefined) } as never);
  });

  afterEach(() => {
    openSpy.mockRestore();
  });

  const cleo = { id: "contact-1", granteeId: "cleo-1", email: "cleo@example.com" } as never;

  it("opens the window to add a legacy contact without asking about the plan", async () => {
    await component.invite();

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0][1]).toEqual({
      data: expect.objectContaining({ readOnly: false }),
    });
  });

  // Keykeeper: a legacy contact's phrase always shows before confirming them,
  // whatever "Don't ask again" says for organization members: a takeover
  // contact gets the whole vault, and the phrase is the only check on the key
  // the server serves (DESIGN.md, "Legacy contacts", "On the hybrid wrap").
  it("shows a legacy contact's phrase before confirming them even with Don't ask again on", async () => {
    const contact = await HybridKeyPair.generate();
    preferences.autoConfirmFingerPrints = { state$: of(true) } as never;
    apiService.getUserPublicKey.mockResolvedValue({
      keykeeperKemPublicKey: contact.publicKeyBase64(),
    } as never);
    accountService.activeAccount$ = of({ id: "grantor-1" }) as never;
    const confirmSpy = jest
      .spyOn(EmergencyAccessConfirmComponent, "open")
      .mockReturnValue({ closed: of(EmergencyAccessConfirmDialogResult.Confirmed) } as never);

    await component.confirm(cleo);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0][1]).toEqual({
      data: expect.objectContaining({ emergencyAccessId: "contact-1", userId: "cleo-1" }),
    });
    expect(emergencyAccessService.confirm).toHaveBeenCalledTimes(1);
    confirmSpy.mockRestore();
  });

  it("confirms nothing when the phrase's dialog is closed", async () => {
    const contact = await HybridKeyPair.generate();
    preferences.autoConfirmFingerPrints = { state$: of(true) } as never;
    apiService.getUserPublicKey.mockResolvedValue({
      keykeeperKemPublicKey: contact.publicKeyBase64(),
    } as never);
    const confirmSpy = jest
      .spyOn(EmergencyAccessConfirmComponent, "open")
      .mockReturnValue({ closed: of(undefined) } as never);

    await component.confirm(cleo);

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(emergencyAccessService.confirm).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("opens an existing legacy contact to change, never read-only", async () => {
    await component.edit({ id: "contact-1", email: "ana@example.com" } as never);

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0][1]).toEqual({
      data: expect.objectContaining({ emergencyAccessId: "contact-1", readOnly: false }),
    });
  });
});
