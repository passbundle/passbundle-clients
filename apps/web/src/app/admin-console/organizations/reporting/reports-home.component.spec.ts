import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router, Routes } from "@angular/router";
import { mock } from "jest-mock-extended";
import { firstValueFrom, NEVER, of } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ProductTierType } from "@bitwarden/common/billing/enums";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";

import { organizationReportingRoutes } from "./organization-reporting.routes";
import { ReportsHomeComponent } from "./reports-home.component";

const ORG = "33333333-3333-3333-3333-333333333333";

/** Every address the Reports page's own children open. */
const pages = (routes: Routes): string[] =>
  routes.flatMap(({ path, children }) =>
    path === "reports" ? (children ?? []).map((c) => c.path ?? "") : pages(children ?? []),
  );

describe("an organization's ReportsHomeComponent", () => {
  async function tiles(isAdmin: boolean, passkeys = false) {
    const configService = mock<ConfigService>();
    configService.getFeatureFlag$.mockReturnValue(of(passkeys) as never);
    TestBed.configureTestingModule({
      providers: [
        { provide: ActivatedRoute, useValue: { params: of({ organizationId: ORG }) } },
        { provide: AccountService, useValue: mockAccountServiceWith("maria" as UserId) },
        { provide: ConfigService, useValue: configService },
        {
          provide: OrganizationService,
          useValue: {
            organizations$: () =>
              of([{ id: ORG, isAdmin, productTierType: ProductTierType.Enterprise }]),
          },
        },
      ],
    });
    const router = { url: `/organizations/${ORG}/reports`, events: NEVER };
    TestBed.overrideProvider(Router, { useValue: router });
    const home = TestBed.runInInjectionContext(() => new ReportsHomeComponent());
    return (await firstValueFrom(home["reports$"])).map((report) => report.route);
  }

  // Upstream's "Member access" had a tile and, in our build, no page: it
  // opened the person's own vault.
  it.each([
    ["an owner or admin", true],
    ["someone else who may see reports", false],
  ])("gives %s only tiles that open a page", async (_, isAdmin) => {
    const routes = await tiles(isAdmin, true);
    expect(routes.length).toBeGreaterThan(5);
    expect(routes.filter((route) => !pages(organizationReportingRoutes).includes(route))).toEqual(
      [],
    );
    expect(routes).not.toContain("member-access-report");
    expect(routes.includes("member-health-report")).toBe(isAdmin);
  });
});
