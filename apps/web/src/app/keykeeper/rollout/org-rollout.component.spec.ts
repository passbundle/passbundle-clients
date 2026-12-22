import { NO_ERRORS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { HeaderModule } from "../../layouts/header/header.module";

import { KeykeeperOrgRolloutComponent } from "./org-rollout.component";
import { RolloutPage } from "./rollout";
import { canSeeRollout } from "./rollout-access";
import { daysAgo, pending, person, summary } from "./rollout.test-helper";

const PAGE: RolloutPage = {
  ...summary({ organizationId: "contoso", name: "Contoso" }),
  members: [
    person({ memberId: "1", name: "Ana", status: "using" }),
    person({
      memberId: "2",
      name: "Ben",
      status: "stopped",
      lastActiveAt: daysAgo(15),
      lastAction: { type: 1000, at: daysAgo(15) },
      devices: [
        { type: 2, kind: "extension", lastSeenAt: daysAgo(15) },
        { type: 1, kind: "phone", lastSeenAt: daysAgo(40) },
      ],
      twoStep: false,
      wayBack: { organization: false, code: false, strict: false },
    }),
    // Waiting for approval: their address and status, nothing about their account.
    pending({ memberId: "3", email: "cy@contoso.test", status: "waiting" }),
    person({
      memberId: "4",
      name: "Dee",
      status: "neverStarted",
      joinedAt: null,
      lastActiveAt: null,
      lastAction: null,
    }),
  ],
};

describe("KeykeeperOrgRolloutComponent", () => {
  let fixture: ComponentFixture<KeykeeperOrgRolloutComponent>;
  let api: MockProxy<ApiService>;

  async function render(answers: Record<string, unknown>) {
    api = mock<ApiService>();
    api.send.mockImplementation(async (_method: string, path: string) => {
      if (path in answers) {
        return answers[path];
      }
      throw { statusCode: 404 };
    });
    // The organization's id is on a route above the page's, as in the admin console.
    const organizationRoute = {
      snapshot: { paramMap: convertToParamMap({ organizationId: "contoso" }) },
      parent: null as ActivatedRoute | null,
    };
    await TestBed.configureTestingModule({
      imports: [KeykeeperOrgRolloutComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({}) }, parent: organizationRoute },
        },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    })
      .overrideComponent(KeykeeperOrgRolloutComponent, {
        remove: { imports: [HeaderModule] },
        add: { schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(KeykeeperOrgRolloutComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, " ");
  const all = (testId: string) =>
    fixture.debugElement
      .queryAll(By.css(`[data-testid="${testId}"]`))
      .map((d) => (d.nativeElement as HTMLElement).textContent!.replace(/\s+/g, " ").trim());

  it("shows an owner the company's numbers, its computers, and its people", async () => {
    await render({
      "/keykeeper/organizations/contoso/rollout": PAGE,
      "/keykeeper/organizations/contoso/extension-inventory": {
        on: true,
        computers: [
          { profiles: [{ extensions: [{ flags: ["passwordManager"] }] }] },
          { profiles: [{ extensions: [{ flags: [] }] }] },
        ],
      },
    });
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/organizations/contoso/rollout",
      null,
      true,
      true,
    );
    expect(all("rollout-using-line")).toEqual(["6 of 12 using it"]);
    expect(text()).toContain("Reporting");
    expect(text()).toContain("Another password manager");
    expect(all("rollout-person-name")).toEqual(["Ben", "Dee", "cy@contoso.test", "Ana"]);
    expect(all("rollout-person-status")).toEqual([
      "Stopped using it",
      "Never started",
      "Waiting Waiting for approval",
      "Using it",
    ]);
    expect(all("rollout-person-last-active")).toEqual(["15 days ago", "never", "", "today"]);
    expect(all("rollout-person-last-did")).toEqual([
      "Signed in, 15 days ago",
      "Nothing yet",
      "",
      "Filled a login, today",
    ]);
    expect(all("rollout-person-device").slice(0, 2)).toEqual([
      "Chrome extension, 15 days ago",
      "iPhone, 40 days ago",
    ]);
    // Blank for Cy, who isn't let in yet: never "no".
    expect(all("rollout-person-two-step")).toEqual([
      "No two-step login",
      "Two-step login on",
      "",
      "Two-step login on",
    ]);
    expect(all("rollout-person-way-back")).toEqual([
      "No way back set up",
      "The organization can recover it",
      "",
      "The organization can recover it",
    ]);
    expect(all("rollout-person-devices")[2]).toBe("");
    // Joined dates for people who joined, "not recorded" where the log doesn't have it.
    expect(all("rollout-person-joined")).toHaveLength(3);
    expect(all("rollout-person-joined")[1]).toBe("Joined: not recorded");
    const guide = fixture.debugElement.query(By.css('[data-testid="rollout-guide"]'));
    expect(guide.nativeElement.getAttribute("href")).toBe("keykeeperBusinessRolloutGuide");
  });

  it("shows a custom role with Access reports everything but weak, reused, and computers", async () => {
    await render({
      "/keykeeper/organizations/contoso/rollout": { ...PAGE, health: null },
    });
    expect(api.send).not.toHaveBeenCalledWith(
      "GET",
      "/keykeeper/organizations/contoso/extension-inventory",
      null,
      true,
      true,
    );
    expect(text()).toContain("Owners and admins also see weak and reused passwords.");
    expect(text()).toContain("Owners and admins see these.");
    expect(text()).not.toContain("Reused");
    expect(all("rollout-person-name")).toHaveLength(4);
  });

  it("says where activity comes from on a server without an event log, and that no action is recorded", async () => {
    await render({
      "/keykeeper/organizations/contoso/rollout": {
        ...PAGE,
        eventLog: false,
        history: { eventLog: false, keptDays: null, since: null },
        members: [
          person({
            memberId: "1",
            name: "Ana",
            status: "using",
            lastActiveAt: daysAgo(0),
            lastAction: null,
            devices: [{ type: 2, kind: "extension", lastSeenAt: daysAgo(0) }],
          }),
        ],
      },
    });
    expect(all("rollout-group-note")).toContain(
      "This server doesn't keep an event log, so activity here is when each person's devices last signed in or renewed their sessions.",
    );
    expect(all("rollout-person-last-active")).toEqual(["today"]);
    expect(all("rollout-person-last-did")).toEqual(["Action not recorded"]);
  });

  it("shows how far back the history goes, and no recorded activity apart from never started", async () => {
    await render({
      "/keykeeper/organizations/contoso/rollout": {
        ...PAGE,
        history: { eventLog: true, keptDays: 7, since: daysAgo(7) },
        using: { activeWeek: 0, using: 0, stopped: 0, neverStarted: 0, noRecord: 1, waiting: 0 },
        members: [
          person({
            memberId: "1",
            name: "Ana",
            status: "noRecord",
            lastActiveAt: null,
            lastAction: null,
          }),
        ],
      },
    });
    expect(all("rollout-group-note").some((n) => n.startsWith("The event log keeps 7 days"))).toBe(
      true,
    );
    const noRecord = fixture.debugElement.query(By.css('[data-number="noRecord"] span'));
    expect(noRecord.nativeElement.textContent.trim()).toBe("1");
    expect(all("rollout-person-status")).toEqual(["No recorded activity"]);
    expect(all("rollout-person-last-active")).toEqual(["not recorded"]);
  });

  it("says why it couldn't load, with Try again", async () => {
    await render({});
    expect(text()).toContain("Couldn't load the Rollout page");
    expect(text()).toContain("Try again");
  });
});

describe("who opens the Rollout page in the admin console", () => {
  const org = (fields: Partial<Organization>) => Object.assign(new Organization(), fields);

  it("is owners, admins, and custom roles with Access reports, where the organization has the company features", () => {
    const none = {} as Organization["permissions"];
    const business = { usePolicies: true, enabled: true, permissions: none };
    const reportsOnly = { accessReports: true } as Organization["permissions"];
    const eventsOnly = { accessEventLogs: true } as Organization["permissions"];
    expect(canSeeRollout(org({ ...business, type: OrganizationUserType.Owner }))).toBe(true);
    expect(canSeeRollout(org({ ...business, type: OrganizationUserType.Admin }))).toBe(true);
    expect(
      canSeeRollout(
        org({ ...business, type: OrganizationUserType.Custom, permissions: reportsOnly }),
      ),
    ).toBe(true);
    expect(
      canSeeRollout(
        org({ ...business, type: OrganizationUserType.Custom, permissions: eventsOnly }),
      ),
    ).toBe(false);
    expect(canSeeRollout(org({ ...business, type: OrganizationUserType.User }))).toBe(false);
    // A family has no company features.
    expect(
      canSeeRollout(org({ ...business, usePolicies: false, type: OrganizationUserType.Owner })),
    ).toBe(false);
  });
});
