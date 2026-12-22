import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";

import { workAccountSentence } from "@bitwarden/common/admin-console/keykeeper/work-account-notice";
import {
  DirectOrganizationInvite,
  OrganizationInviteService,
} from "@bitwarden/common/auth/organization-invite";

import { KeykeeperWorkAccountInviteComponent } from "./work-account-invite.component";

const ORG = "11111111-2222-3333-4444-555555555555";
const MEMBER = "66666666-7777-8888-9999-000000000000";

function invite(extra: Record<string, string> = {}) {
  return DirectOrganizationInvite.fromUrlParams({
    organizationId: ORG,
    organizationUserId: MEMBER,
    email: "ana@harbor-dental.example",
    organizationName: "Harbor Dental",
    token: "token",
    initOrganization: "false",
    orgUserHasExistingUser: "false",
    ...extra,
  });
}

// DESIGN.md, "Work and personal", "Saying plainly what's the company's".
describe("the emailed invitation's page", () => {
  async function shown(stashed: DirectOrganizationInvite | null) {
    const invites = mock<OrganizationInviteService>();
    invites.getOrganizationInvite.mockResolvedValue(stashed);
    // Each call sets up a page of its own, so one test can look at two.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: OrganizationInviteService, useValue: invites }],
    });
    const notice = TestBed.runInInjectionContext(() => new KeykeeperWorkAccountInviteComponent());
    await notice.ngOnInit();
    return (notice as any).sentence();
  }

  it("says a work account's contents are the organization's", async () => {
    await expect(shown(invite({ keykeeperWorkAccount: "1" }))).resolves.toBe(
      workAccountSentence("Harbor Dental"),
    );
  });

  it("names the MSP for an MSP's client", async () => {
    await expect(
      shown(invite({ keykeeperWorkAccount: "1", keykeeperMspName: "Northwind IT" })),
    ).resolves.toBe(workAccountSentence("Harbor Dental", "Northwind IT"));
  });

  it("says nothing without the link's values, or without an invitation", async () => {
    await expect(shown(invite())).resolves.toBeNull();
    await expect(shown(null)).resolves.toBeNull();
  });
});
