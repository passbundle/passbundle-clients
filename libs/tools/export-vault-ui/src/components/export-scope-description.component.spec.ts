import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "@bitwarden/common/admin-console/enums";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";

import { ExportScopeDescriptionComponent } from "./export-scope-description.component";

const ORG = "22222222-2222-4222-8222-222222222222" as OrganizationId;
const SHARED = "exportingOrganizationVaultScopeDescription";
const WHOLE =
  "All items of Acme Dental will export, including those in no shared folder. Personal items will not.";

/** Keykeeper: what the Export page says is exported (DESIGN.md, "Folders and permissions"). */
describe("ExportScopeDescriptionComponent", () => {
  async function said(
    member: object,
    inputs: { organizationId?: OrganizationId; fromAdminConsole?: boolean; sentence?: string },
  ) {
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(
      of([
        {
          id: ORG,
          name: "Acme Dental",
          status: OrganizationUserStatusType.Confirmed,
          canAccessExport: true,
          isAdmin: false,
          permissions: {},
          ...member,
        },
      ]) as never,
    );
    const t = (key: string, ...values: string[]) =>
      key?.startsWith("keykeeper") ? translate(key, ...values) : key;
    await TestBed.configureTestingModule({
      imports: [ExportScopeDescriptionComponent],
      providers: [
        {
          provide: AccountService,
          useValue: mockAccountServiceWith("11111111-1111-4111-8111-111111111111" as UserId),
        },
        { provide: I18nService, useValue: { t } },
        { provide: OrganizationService, useValue: organizationService },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ExportScopeDescriptionComponent);
    fixture.componentRef.setInput("organizationId", inputs.organizationId);
    fixture.componentRef.setInput("fromAdminConsole", inputs.fromAdminConsole ?? false);
    fixture.componentRef.setInput("orgExportDescription", inputs.sentence ?? SHARED);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(process.nextTick);
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent?.trim();
  }

  const onItsPage = { organizationId: ORG, fromAdminConsole: true };

  it("says everything exports to owners, admins, and a custom role with access to all items", async () => {
    expect(await said({ isAdmin: true }, onItsPage)).toBe(WHOLE);
    TestBed.resetTestingModule();
    expect(await said({ permissions: { keykeeperAccessAllItems: true } }, onItsPage)).toBe(WHOLE);
  });

  it("says the folders they can export to any other custom role", async () => {
    expect(await said({}, onItsPage)).toBe(SHARED);
  });

  it("says the folders they can export to everyone in the Password Manager, which exports those", async () => {
    expect(await said({ isAdmin: true }, { organizationId: ORG })).toBe(SHARED);
  });

  it("keeps upstream's sentence where the organization owns its members' items", async () => {
    const sentence = "exportingOrganizationVaultFromAdminConsoleWithDataOwnershipDesc";
    expect(await said({ isAdmin: true }, { ...onItsPage, sentence })).toBe(sentence);
  });

  it("says personal items for a person's own vault", async () => {
    expect(await said({ isAdmin: true }, { fromAdminConsole: true })).toBe(
      "exportingIndividualVaultScopeDescription",
    );
  });
});
