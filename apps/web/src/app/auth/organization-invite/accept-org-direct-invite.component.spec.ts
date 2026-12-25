import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AcceptFlowService } from "@bitwarden/angular/auth/accept-flow";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { UserId } from "@bitwarden/common/types/guid";
import { ToastService } from "@bitwarden/components";

import { RouterService } from "../../core/router.service";

import { AcceptOrgDirectInviteComponent } from "./accept-org-direct-invite.component";

// Keykeeper: the server's operator's invitations were sent to this address
// before they had their own, so the server says what each link's token is
// (DESIGN.md, "An invitation from the server's operator").

const FAKE_ID = "00000000-0000-0000-0000-000000000000";
const answered = (kind: string) => ({
  kind,
  from: "Harbor Print Vault",
  email: "maria@example.test",
  organizationId: FAKE_ID,
  memberId: FAKE_ID,
  hasAccount: false,
  signInWith: null as string | null,
  recoverySteps: kind === "server",
  resetBy: null as string | null,
  strict: false,
});

describe("AcceptOrgDirectInviteComponent", () => {
  let api: MockProxy<ApiService>;
  let acceptFlow: MockProxy<AcceptFlowService>;
  let routerService: MockProxy<RouterService>;
  let invites: MockProxy<OrganizationInviteService>;
  let navigate: jest.SpyInstance;
  /** Who's signed in in this browser, and the organizations it knows they're in. */
  let signedInAs: string | null;
  let organizations: Partial<Organization>[];
  let fixture: ComponentFixture<AcceptOrgDirectInviteComponent>;

  beforeEach(() => {
    signedInAs = null;
    organizations = [];
  });

  async function open(answer: unknown, params: Record<string, string> = { token: "the-token" }) {
    TestBed.resetTestingModule();
    api = mock<ApiService>();
    if (answer instanceof ErrorResponse || answer instanceof Error) {
      api.send.mockRejectedValue(answer);
    } else {
      api.send.mockResolvedValue(answer);
    }
    acceptFlow = mock<AcceptFlowService>();
    routerService = mock<RouterService>();
    invites = mock<OrganizationInviteService>();
    const accounts = mock<AccountService>();
    accounts.activeAccount$ = of(
      signedInAs == null
        ? null
        : { id: "theo" as UserId, email: signedInAs, emailVerified: true, name: undefined },
    ) as AccountService["activeAccount$"];
    await TestBed.configureTestingModule({
      imports: [AcceptOrgDirectInviteComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParams: of(params) } },
        { provide: ApiService, useValue: api },
        { provide: AcceptFlowService, useValue: acceptFlow },
        { provide: RouterService, useValue: routerService },
        { provide: OrganizationInviteService, useValue: invites },
        { provide: AccountService, useValue: accounts },
        {
          provide: OrganizationService,
          useValue: { organizations$: () => of(organizations as Organization[]) },
        },
        { provide: ToastService, useValue: mock<ToastService>() },
        {
          provide: I18nService,
          useValue: { t: (...said: unknown[]) => said.filter((s) => s != null).join(" ") },
        },
      ],
    }).compileComponents();
    navigate = jest.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    fixture = TestBed.createComponent(AcceptOrgDirectInviteComponent);
    await settle();
  }

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("sends an operator's old link to its own page, with the token alone", async () => {
    // Whatever else the link says, the token is what the server goes by.
    await open(answered("server"), {
      token: "the-token",
      organizationName: "Somebody Else",
      organizationId: "33333333-3333-3333-3333-333333333333",
    });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/invitations/about",
      { token: "the-token" },
      false,
      true,
    );
    expect(navigate).toHaveBeenCalledWith(["/accept-invitation"], {
      queryParams: { token: "the-token" },
      replaceUrl: true,
    });
    // Nor does signing in later come back here, to join an organization there isn't.
    expect(routerService.getAndClearLoginRedirectUrl).toHaveBeenCalled();
    expect(acceptFlow.run).not.toHaveBeenCalled();
  });

  it("goes on as before for an organization's invitation, and comes back to it after signing in", async () => {
    await open(answered("organization"));
    expect(acceptFlow.run).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(routerService.getAndClearLoginRedirectUrl).not.toHaveBeenCalled();
  });

  // Someone who joined long ago signs in from the page that says it ended. It
  // brought them back here, to an error about a link they had no use for.
  it("goes on to say that one ended, and doesn't come back to it after signing in", async () => {
    await open(new ErrorResponse({ message: "" }, 400));
    expect(routerService.getAndClearLoginRedirectUrl).toHaveBeenCalledTimes(1);
    expect(acceptFlow.run).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  describe("opened again by someone still signed in", () => {
    const HARBOR = "33333333-3333-3333-3333-333333333333";
    const link = {
      token: "the-token",
      email: "Theo@example.test",
      organizationId: HARBOR,
      organizationName: "Harbor Print Co",
    };
    const ended = new ErrorResponse({ message: "" }, 400);

    beforeEach(() => {
      signedInAs = "theo@example.test";
      organizations = [{ id: HARBOR as Organization["id"], isMember: true }];
    });

    // It asked to accept what they had accepted, and said that had failed.
    it("opens the vault of someone who's in that organization, with nothing to accept", async () => {
      await open(ended, link);
      expect(acceptFlow.run).not.toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(["/"]);
      expect(invites.clearOrganizationInvite).toHaveBeenCalled();
      expect(routerService.getAndClearLoginRedirectUrl).toHaveBeenCalled();
    });

    // Removed and invited again, the list here can still have the organization.
    it("accepts an invitation that waits, whatever this browser's list says", async () => {
      await open(answered("organization"), link);
      expect(acceptFlow.run).toHaveBeenCalledTimes(1);
      expect(navigate).not.toHaveBeenCalled();
    });

    // Where the company has a rule for master passwords, going on signed them
    // out first, for an invitation with nothing to accept.
    it.each<[string, () => void]>([
      ["who isn't in it", () => (organizations = [])],
      ["who only looks after it, for an MSP", () => (organizations[0].isMember = false)],
      ["in as someone else", () => (signedInAs = "ana@example.test")],
    ])("says that it ended, and keeps signed in, someone %s", async (_, change) => {
      change();
      await open(ended, link);
      const page = fixture.nativeElement as HTMLElement;
      expect(page.querySelector("h1")?.textContent).toBe("keykeeperInvitationEndedTitle");
      expect(
        page.querySelector('[data-testid="keykeeper-invitation-ended"]')?.textContent?.trim(),
      ).toBe(`keykeeperInvitationEndedSignedIn ${signedInAs}`);
      expect(page.querySelector("a")?.getAttribute("href")).toBe("/vault");
      expect(acceptFlow.run).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      // Nor does signing in later come back to it, or go by its company's rules.
      expect(invites.clearOrganizationInvite).toHaveBeenCalled();
      expect(routerService.getAndClearLoginRedirectUrl).toHaveBeenCalled();
    });

    // Only the server's word that it ended skips what upstream does before
    // it's accepted: checking their master password against the company's rules.
    it.each([
      ["waits", answered("organization")],
      ["is the operator's", answered("server")],
      ["couldn't be asked about", new Error("offline")],
      ["was asked about too often", new ErrorResponse({ message: "Too many requests" }, 429)],
      ["met a server error", new ErrorResponse({ message: "" }, 503)],
      ["got an answer that says nothing", {}],
    ])("doesn't take one that %s for ended", async (_, answer) => {
      organizations = [];
      await open(answer, link);
      const page = fixture.nativeElement as HTMLElement;
      expect(page.querySelector('[data-testid="keykeeper-invitation-ended"]')).toBeNull();
      expect(invites.clearOrganizationInvite).not.toHaveBeenCalled();
    });
  });

  // It went on to an organization's sign-up, which has no recovery steps.
  it.each([
    ["no connection", new Error("offline")],
    ["too many requests", new ErrorResponse({ message: "Too many requests" }, 429)],
    ["a server error", new ErrorResponse({ message: "" }, 502)],
  ])("offers Try again when the server doesn't say which it is: %s", async (_, failure) => {
    const page = () => fixture.nativeElement as HTMLElement;
    const again = () =>
      page().querySelector<HTMLButtonElement>('[data-testid="keykeeper-try-again"]');
    await open(failure);
    expect(acceptFlow.run).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(routerService.getAndClearLoginRedirectUrl).not.toHaveBeenCalled();
    expect(
      page().querySelector('[data-testid="keykeeper-invitation-no-answer"]')?.textContent?.trim(),
    ).toBe("keykeeperNoAnswer");

    // An operator's, once the server answers, goes to its own page.
    api.send.mockResolvedValue(answered("server"));
    again()!.click();
    await settle();
    expect(navigate).toHaveBeenCalledWith(["/accept-invitation"], {
      queryParams: { token: "the-token" },
      replaceUrl: true,
    });
    expect(acceptFlow.run).not.toHaveBeenCalled();

    // An organization's goes on as before.
    await open(failure);
    api.send.mockResolvedValue(answered("organization"));
    again()!.click();
    await settle();
    expect(acceptFlow.run).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("goes on as before for a link with no token, asking nothing", async () => {
    await open(answered("server"), {});
    expect(api.send).not.toHaveBeenCalled();
    expect(acceptFlow.run).toHaveBeenCalledTimes(1);
  });
});
