import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import { Policy } from "@bitwarden/common/admin-console/models/domain/policy";
import {
  DirectOrganizationInvite,
  OrganizationInvite,
  OrganizationInviteService,
  OrgInviteKind,
} from "@bitwarden/common/auth/organization-invite";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KeykeeperSignInToJoinComponent } from "./keykeeper-sign-in-to-join.component";

/** Ours in words; upstream's (the callout's own) by their keys. */
const t = (key: string, ...values: string[]) =>
  key?.startsWith("keykeeper") ? translate(key, ...values) : key;

const HARBOR = "33333333-3333-3333-3333-333333333333";
const LINE =
  "Sign in to join Harbor Print Co. It has rules for master passwords, so yours is checked when you sign in with it.";

const invite = new DirectOrganizationInvite({
  email: "theo@example.test",
  initOrganization: false,
  orgUserHasExistingUser: true,
  organizationId: HARBOR,
  // Anyone can edit a link.
  organizationName: "Somebody Else",
  organizationUserId: HARBOR,
  token: "the-token",
});
const answered = {
  kind: "organization",
  from: "Harbor Print Co",
  email: "theo@example.test",
  organizationId: HARBOR,
  memberId: HARBOR,
};
const rule = (type: PolicyType, enabled = true) => ({ type, enabled }) as Policy;

describe("KeykeeperSignInToJoinComponent", () => {
  let fixture: ComponentFixture<KeykeeperSignInToJoinComponent>;
  let api: MockProxy<ApiService>;
  let invites: MockProxy<OrganizationInviteService>;

  const said = () => {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ").trim();
  };

  async function open(email = "") {
    await TestBed.configureTestingModule({
      imports: [KeykeeperSignInToJoinComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: OrganizationInviteService, useValue: invites },
        { provide: I18nService, useValue: { t } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperSignInToJoinComponent);
    fixture.componentRef.setInput("email", email);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(() => {
    api = mock<ApiService>();
    api.send.mockResolvedValue(answered);
    invites = mock<OrganizationInviteService>();
    invites.getOrganizationInvite.mockResolvedValue(invite);
    invites.getOrgPoliciesForInvite.mockResolvedValue([rule(PolicyType.MasterPassword)]);
  });

  it("says which company they sign in to join, by the server's name for it, and why", async () => {
    await open();
    expect(said()).toBe(LINE);
  });

  it("stays while the invitation's own email is typed, and goes for someone else's", async () => {
    await open("THEO@example.test ");
    expect(said()).toBe(LINE);
    fixture.componentRef.setInput("email", "the");
    expect(said()).toBe(LINE);
    fixture.componentRef.setInput("email", "ana@example.test");
    expect(said()).toBe("");
  });

  it.each<[string, () => void]>([
    ["no invitation is kept", () => invites.getOrganizationInvite.mockResolvedValue(null)],
    [
      "a company's open link is",
      () =>
        invites.getOrganizationInvite.mockResolvedValue({
          kind: OrgInviteKind.Open,
        } as OrganizationInvite),
    ],
    [
      "the company has no rules for master passwords",
      () =>
        invites.getOrgPoliciesForInvite.mockResolvedValue([
          rule(PolicyType.MasterPassword, false),
          rule(PolicyType.SingleOrg),
        ]),
    ],
    ["the server gave none", () => invites.getOrgPoliciesForInvite.mockResolvedValue(undefined)],
    [
      "the invitation ended since",
      () => api.send.mockRejectedValue(new ErrorResponse({ message: "" }, 400)),
    ],
    ["the server can't be asked", () => api.send.mockRejectedValue(new Error("offline"))],
    [
      "it's the server's operator's",
      () => api.send.mockResolvedValue({ ...answered, kind: "server" }),
    ],
  ])("says nothing when %s", async (_, change) => {
    change();
    await open();
    expect(said()).toBe("");
  });
});
