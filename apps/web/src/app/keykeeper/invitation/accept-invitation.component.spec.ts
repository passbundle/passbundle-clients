import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KeykeeperAcceptInvitationComponent } from "./accept-invitation.component";

// Keykeeper: the page the operator's invitation opens asks the server what the
// link's token is, and reads nothing else in the link (DESIGN.md, "An
// invitation from the server's operator").

const FAKE_ID = "00000000-0000-0000-0000-000000000000";
const MARIA = "maria@example.test";
const OPERATORS = {
  kind: "server",
  from: "Harbor Print Vault",
  email: MARIA,
  organizationId: FAKE_ID,
  memberId: FAKE_ID,
  hasAccount: false,
  signInWith: null as string | null,
  recoverySteps: true,
  resetBy: null as string | null,
  strict: false,
};

describe("KeykeeperAcceptInvitationComponent", () => {
  let api: MockProxy<ApiService>;
  let invites: MockProxy<OrganizationInviteService>;
  let router: Router;
  let fixture: ComponentFixture<KeykeeperAcceptInvitationComponent>;

  const shows = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector(`[data-testid="${id}"]`);

  async function open(
    answer: unknown,
    { params = { token: "the-token" } as Record<string, string>, signedInAs = "" } = {},
  ) {
    TestBed.resetTestingModule();
    api = mock<ApiService>();
    if (answer instanceof Error || answer instanceof ErrorResponse) {
      api.send.mockRejectedValue(answer);
    } else {
      api.send.mockResolvedValue(answer);
    }
    invites = mock<OrganizationInviteService>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperAcceptInvitationComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParams: of(params) } },
        { provide: ApiService, useValue: api },
        { provide: OrganizationInviteService, useValue: invites },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        {
          provide: AuthService,
          useValue: {
            activeAccountStatus$: of(
              signedInAs ? AuthenticationStatus.Unlocked : AuthenticationStatus.LoggedOut,
            ),
          },
        },
        {
          provide: AccountService,
          useValue: { activeAccount$: of(signedInAs ? { email: signedInAs } : null) },
        },
      ],
    }).compileComponents();
    router = TestBed.inject(Router);
    jest.spyOn(router, "navigate").mockResolvedValue(true);
    fixture = TestBed.createComponent(KeykeeperAcceptInvitationComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("goes on to signing up with the address and ids the server signed", async () => {
    // Anything else in the link is ignored.
    await open(OPERATORS, {
      params: { token: "the-token", email: "eve@example.test", organizationId: "evil" },
    });

    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/invitations/about",
      { token: "the-token" },
      false,
      true,
    );
    expect(invites.setOrganizationInvite).toHaveBeenCalledWith(
      expect.objectContaining({
        email: MARIA,
        organizationId: FAKE_ID,
        organizationUserId: FAKE_ID,
        token: "the-token",
      }),
    );
    expect(router.navigate).toHaveBeenCalledWith(["/finish-signup"], {
      queryParams: { email: MARIA },
      replaceUrl: true,
    });
  });

  it("goes to sign in for an address with an account, and to single sign-on where that's the only way", async () => {
    await open({ ...OPERATORS, hasAccount: true });
    expect(router.navigate).toHaveBeenCalledWith(["/login"], {
      queryParams: { email: MARIA },
      replaceUrl: true,
    });

    await open({ ...OPERATORS, signInWith: "the-identifier" });
    expect(router.navigate).toHaveBeenCalledWith(["/sso"], {
      queryParams: { email: MARIA, identifier: "the-identifier" },
      replaceUrl: true,
    });
    expect(invites.setOrganizationInvite).not.toHaveBeenCalled();
  });

  it.each([
    ["one that ended or was canceled", new ErrorResponse({ message: "ended" }, 400), undefined],
    ["an organization's invitation", { ...OPERATORS, kind: "organization" }, undefined],
    ["a link without its token", OPERATORS, {}],
  ])("signs nobody up with %s", async (_, answer, params) => {
    await open(answer, params ? { params } : undefined);
    expect(shows("accept-invitation-ended")).not.toBeNull();
    expect(invites.setOrganizationInvite).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("offers to try again when the server doesn't answer", async () => {
    await open(new Error("offline"));
    expect(shows("accept-invitation-unreachable")).not.toBeNull();
  });

  it("says whose it is to someone else signed in here, and takes its own person to the vault", async () => {
    await open(OPERATORS, { signedInAs: "ben@example.test" });
    const said = shows("accept-invitation-someone-else")?.textContent;
    expect(said).toContain("ben@example.test");
    expect(said).toContain(MARIA);
    expect(invites.setOrganizationInvite).not.toHaveBeenCalled();

    await open({ ...OPERATORS, hasAccount: true }, { signedInAs: "Maria@Example.test" });
    expect(router.navigate).toHaveBeenCalledWith(["/vault"], { replaceUrl: true });
  });
});
