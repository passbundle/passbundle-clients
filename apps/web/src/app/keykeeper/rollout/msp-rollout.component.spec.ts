import { NO_ERRORS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";

import { HeaderModule } from "../../layouts/header/header.module";

import { KeykeeperMspRolloutComponent } from "./msp-rollout.component";
import { RolloutSummary } from "./rollout";
import { daysAgo, person, summary } from "./rollout.test-helper";

const MSPS = {
  data: [
    { id: "northwind", name: "Northwind IT", role: "admin" },
    { id: "litware", name: "Litware IT", role: "technician" },
  ],
  setUpAllowed: true,
};

const client = (
  organizationId: string,
  name: string,
  using: RolloutSummary["using"],
  fields: Partial<RolloutSummary> = {},
) => summary({ organizationId, name, using, ...fields });

const DENTAL = client("dental", "Acme Dental", {
  activeWeek: 1,
  using: 1,
  stopped: 1,
  neverStarted: 1,
  waiting: 1,
});
const LAW = client("law", "Baker Law", {
  activeWeek: 4,
  using: 4,
  stopped: 0,
  neverStarted: 0,
  waiting: 0,
});
// A technician whose role at Cafe is a custom one with Access reports.
const CAFE = client(
  "cafe",
  "Cafe Rio",
  { activeWeek: 0, using: 0, stopped: 0, neverStarted: 2, waiting: 0 },
  { health: null },
);

describe("KeykeeperMspRolloutComponent", () => {
  let fixture: ComponentFixture<KeykeeperMspRolloutComponent>;
  let api: MockProxy<ApiService>;

  async function render(
    answers: Record<string, unknown>,
    query: Record<string, string> = {},
    failing: Record<string, unknown> = {},
  ) {
    api = mock<ApiService>();
    api.send.mockImplementation(async (_method: string, path: string) => {
      if (path in failing) {
        throw failing[path];
      }
      if (path in answers) {
        return answers[path];
      }
      throw { statusCode: 404 };
    });
    await TestBed.configureTestingModule({
      imports: [KeykeeperMspRolloutComponent],
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: api },
        { provide: AccountService, useValue: { activeAccount$: of({ id: "user-1" }) } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
        },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    })
      .overrideComponent(KeykeeperMspRolloutComponent, {
        remove: { imports: [HeaderModule] },
        add: { schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(KeykeeperMspRolloutComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, " ");
  const all = (testId: string) =>
    fixture.debugElement
      .queryAll(By.css(`[data-testid="${testId}"]`))
      .map((d) => d.nativeElement as HTMLElement);
  const cardNumbers = (card: HTMLElement) =>
    Object.fromEntries(
      Array.from(card.querySelectorAll('[data-testid="rollout-number"]')).map((n) => [
        n.getAttribute("data-number"),
        n.querySelector("span")!.textContent!.trim(),
      ]),
    );

  beforeEach(() => localStorage.clear());

  it("shows a card per client, the ones that need help first, with their numbers and bar", async () => {
    await render({
      "/keykeeper/msp": MSPS,
      "/keykeeper/msp/northwind/rollout": { object: "list", data: [LAW, CAFE, DENTAL] },
      "/keykeeper/msp/northwind/extension-inventory": {
        data: [
          {
            organizationId: "dental",
            on: true,
            computers: 3,
            flagged: 1,
            passwordManagers: 1,
            computersWithPasswordManagers: 2,
          },
        ],
      },
    });
    expect(all("rollout-card-name").map((n) => n.textContent!.trim())).toEqual([
      "Cafe Rio",
      "Acme Dental",
      "Baker Law",
    ]);
    const [cafe, dental, law] = all("rollout-card");
    expect(dental.querySelector('[data-testid="rollout-using-line"]')!.textContent!.trim()).toBe(
      "1 of 4 using it",
    );
    expect(
      Array.from(dental.querySelectorAll("[data-segment]")).map((s) => [
        s.getAttribute("data-segment"),
        (s as HTMLElement).style.width,
      ]),
    ).toEqual([
      ["using", "25%"],
      ["stopped", "25%"],
      ["neverStarted", "25%"],
      ["waiting", "25%"],
    ]);
    expect(cardNumbers(dental)).toMatchObject({
      invited: "1",
      joined: "10",
      extension: "8",
      activeWeek: "1",
      stopped: "1",
      neverStarted: "1",
      weak: "4",
      reporting: "3",
      otherManager: "2",
    });
    // Every number has its line under the pointer.
    for (const n of Array.from(dental.querySelectorAll('[data-testid="rollout-number"]'))) {
      expect(n.getAttribute("title")!.length).toBeGreaterThan(10);
    }
    // A client the extension inventory doesn't list has no Computers group.
    expect(law.textContent).not.toContain("Computers");
    // A custom role's card leaves weak, reused, and computers to owners and admins.
    expect(cardNumbers(cafe).weak).toBeUndefined();
    expect(cafe.textContent).toContain("Owners and admins see these.");
    expect(all("rollout-guide")[0].getAttribute("href")).toBe("keykeeperMspRolloutGuide");
    expect(text()).toContain("Northwind IT");
  });

  it("shows the MSP the console named in the address", async () => {
    await render(
      {
        "/keykeeper/msp": MSPS,
        "/keykeeper/msp/litware/rollout": { data: [LAW] },
      },
      { msp: "litware" },
    );
    expect(text()).toContain("Litware IT");
    expect(all("rollout-card-name").map((n) => n.textContent!.trim())).toEqual(["Baker Law"]);
    expect(api.send).not.toHaveBeenCalledWith(
      "GET",
      "/keykeeper/msp/northwind/rollout",
      null,
      true,
      true,
    );
  });

  it("opens a client's people, who stopped and never started first, and goes back", async () => {
    await render({
      "/keykeeper/msp": MSPS,
      "/keykeeper/msp/northwind/rollout": { data: [DENTAL, LAW] },
      "/keykeeper/organizations/dental/rollout": {
        ...DENTAL,
        members: [
          person({ memberId: "1", name: "Ana", status: "using" }),
          person({
            memberId: "2",
            name: "Ben",
            email: "ben@dental.test",
            status: "stopped",
            lastActiveAt: daysAgo(20),
            lastAction: { type: 1111, at: daysAgo(20) },
            devices: [{ type: 2, kind: "extension", lastSeenAt: daysAgo(2) }],
          }),
          person({
            memberId: "3",
            name: "Cy",
            status: "neverStarted",
            lastActiveAt: null,
            lastAction: null,
          }),
          person({ memberId: "4", name: null, email: "dee@dental.test", status: "invited" }),
        ],
      },
    });
    const open = all("rollout-open-client");
    expect(open[0].getAttribute("aria-label")).toBe("See the people at Acme Dental");
    open[0].click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(all("rollout-client-name")[0].textContent!.trim()).toBe("Acme Dental");
    expect(all("rollout-person-name").map((n) => n.textContent!.trim())).toEqual([
      "Ben",
      "Cy",
      "dee@dental.test",
      "Ana",
    ]);
    const lastActive = all("rollout-person-last-active").map((n) => n.textContent!.trim());
    expect(lastActive).toEqual(["20 days ago", "never", "today", "today"]);
    expect(all("rollout-person-last-did")[0].textContent!.trim()).toBe(
      "Copied a password, 20 days ago",
    );
    expect(all("rollout-person-devices")[0].textContent!.trim()).toBe("Chrome extension, 2 days ago");
    expect(all("rollout-person-status")[2].textContent!.replace(/\s+/g, " ").trim()).toBe(
      "Waiting Invited, hasn't joined yet",
    );

    all("rollout-back")[0].click();
    fixture.detectChanges();
    expect(all("rollout-card-name").length).toBe(2);
    expect(all("rollout-person").length).toBe(0);
  });

  it("says why it couldn't load, with Try again", async () => {
    await render(
      { "/keykeeper/msp": MSPS },
      {},
      { "/keykeeper/msp/northwind/rollout": { statusCode: 500, message: "boom" } },
    );
    expect(all("rollout-error").length).toBe(1);
    expect(text()).toContain("Couldn't load the Rollout page");
    expect(text()).toContain("Try again");
  });

  it("tells someone on no MSP's staff where the console is", async () => {
    await render({ "/keykeeper/msp": { data: [], setUpAllowed: true } });
    expect(all("rollout-no-msp")[0].textContent).toContain(
      "You're not on an MSP's staff, so there are no clients to show.",
    );
  });
});
