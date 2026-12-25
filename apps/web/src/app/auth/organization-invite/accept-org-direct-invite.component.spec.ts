import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AcceptFlowService } from "@bitwarden/angular/auth/accept-flow";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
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
  let navigate: jest.SpyInstance;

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
    await TestBed.configureTestingModule({
      imports: [AcceptOrgDirectInviteComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParams: of(params) } },
        { provide: ApiService, useValue: api },
        { provide: AcceptFlowService, useValue: acceptFlow },
        { provide: RouterService, useValue: routerService },
        { provide: OrganizationInviteService, useValue: mock<OrganizationInviteService>() },
        { provide: AccountService, useValue: mock<AccountService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    navigate = jest.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    await TestBed.createComponent(AcceptOrgDirectInviteComponent).componentInstance.ngOnInit();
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

  it.each([
    ["an organization's invitation", answered("organization")],
    ["one that ended, which upstream's page says", new ErrorResponse({ message: "" }, 400)],
    ["a server that can't be asked", new Error("offline")],
  ])("goes on as before for %s", async (_, answer) => {
    await open(answer);
    expect(acceptFlow.run).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(routerService.getAndClearLoginRedirectUrl).not.toHaveBeenCalled();
  });

  it("goes on as before for a link with no token, asking nothing", async () => {
    await open(answered("server"), {});
    expect(api.send).not.toHaveBeenCalled();
    expect(acceptFlow.run).toHaveBeenCalledTimes(1);
  });
});
