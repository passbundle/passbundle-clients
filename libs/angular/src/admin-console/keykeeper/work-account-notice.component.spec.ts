import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import { workAccountSentence } from "@bitwarden/common/admin-console/keykeeper/work-account-notice";
import { CollectionTypes } from "@bitwarden/common/admin-console/models/collections";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { Policy } from "@bitwarden/common/admin-console/models/domain/policy";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import {
  KeykeeperOwnFolderLineComponent,
  KeykeeperWorkAccountNoticeComponent,
} from "./work-account-notice.component";

const USER = "user-1" as UserId;

// DESIGN.md, "Work and personal", "Saying plainly what's the company's".
describe("the work account's sentence in the web vault and the extension", () => {
  let organizations: Organization[];
  let policies: Policy[];

  beforeEach(() => {
    organizations = [
      Object.assign(new Organization(), {
        id: "harbor",
        name: "Harbor Dental",
        keykeeperMspName: null,
      }),
    ];
    policies = [
      Object.assign(new Policy(), {
        organizationId: "harbor",
        type: PolicyType.OrganizationDataOwnership,
        enabled: true,
      }),
    ];
    const accountService = mockAccountServiceWith(USER);
    const organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockImplementation(() => of(organizations));
    const policyService = mock<PolicyService>();
    policyService.policies$.mockImplementation(() => of(policies));
    TestBed.configureTestingModule({
      providers: [
        { provide: AccountService, useValue: accountService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: PolicyService, useValue: policyService },
        { provide: StateProvider, useValue: new FakeStateProvider(accountService) },
      ],
    });
  });

  it("shows the notice once after unlocking, and not again after OK", async () => {
    const first = TestBed.runInInjectionContext(() => new KeykeeperWorkAccountNoticeComponent());
    await first.ngOnInit();
    const shown = (first as any).notice();
    expect(shown).toEqual({
      organizationId: "harbor",
      sentence: workAccountSentence("Harbor Dental"),
    });
    await (first as any).ok(shown);
    expect((first as any).notice()).toBeNull();

    const again = TestBed.runInInjectionContext(() => new KeykeeperWorkAccountNoticeComponent());
    await again.ngOnInit();
    expect((again as any).notice()).toBeNull();
  });

  it("shows no notice for an organization without Remove individual vault", async () => {
    policies = [];
    const notice = TestBed.runInInjectionContext(() => new KeykeeperWorkAccountNoticeComponent());
    await notice.ngOnInit();
    expect((notice as any).notice()).toBeNull();
  });

  it("puts the line on the person's own folder only", async () => {
    const line = TestBed.runInInjectionContext(() => new KeykeeperOwnFolderLineComponent());
    await line.show({ organizationId: "harbor", type: CollectionTypes.DefaultUserCollection });
    expect((line as any).line()).toBe(workAccountSentence("Harbor Dental"));
    await line.show({ organizationId: "harbor", type: CollectionTypes.SharedCollection });
    expect((line as any).line()).toBeNull();
  });
});
