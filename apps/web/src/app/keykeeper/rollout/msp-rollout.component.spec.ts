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
import { daysAgo, pending, person, summary } from "./rollout.test-helper";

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
  noRecord: 0,
  waiting: 1,
});
const LAW = client("law", "Baker Law", {
  activeWeek: 4,
  using: 4,
  stopped: 0,
  neverStarted: 0,
  noRecord: 0,
  waiting: 0,
});
// A technician whose role at Cafe is a custom one with Access reports.
const CAFE = client(
  "cafe",
  "Cafe Rio",
  { activeWeek: 0, using: 0, stopped: 0, neverStarted: 2, noRecord: 0, waiting: 0 },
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
    // The numbers come first, then the bar.
    const firstNumber = dental.querySelector('[data-testid="rollout-number"]')!;
    const bar = dental.querySelector('[data-testid="rollout-bar"]')!;
    expect(
      firstNumber.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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
          pending({ memberId: "4", email: "dee@dental.test", status: "invited" }),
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
    expect(lastActive).toEqual(["20 days ago", "never", "", "today"]);
    // Nothing about the invited person's account: blank, never "None" or "No".
    expect(all("rollout-person-devices")[2].textContent!.trim()).toBe("");
    expect(all("rollout-person-two-step")[2].textContent!.trim()).toBe("");
    expect(all("rollout-person-last-did")[0].textContent!.trim()).toBe(
      "Copied a password, 20 days ago",
    );
    expect(all("rollout-person-devices")[0].textContent!.trim()).toBe(
      "Chrome extension, 2 days ago",
    );
    expect(all("rollout-person-status")[2].textContent!.replace(/\s+/g, " ").trim()).toBe(
      "Waiting Invited, hasn't joined yet",
    );

    all("rollout-back")[0].click();
    fixture.detectChanges();
    expect(all("rollout-card-name").length).toBe(2);
    expect(all("rollout-person").length).toBe(0);
  });

  it("shows the latest answer when a client is opened again, and a late one changes nothing", async () => {
    await render({
      "/keykeeper/msp": MSPS,
      "/keykeeper/msp/northwind/rollout": { data: [DENTAL] },
    });
    // Each opening's answer waits until the test lets it go.
    const held: ((page: unknown) => void)[] = [];
    api.send.mockImplementation(async (_method: string, path: string) => {
      if (path === "/keykeeper/organizations/dental/rollout") {
        return new Promise((resolve) => held.push(resolve));
      }
      throw { statusCode: 404 };
    });
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    // Open, back, and open again: two answers on their way.
    all("rollout-open-client")[0].click();
    await settle();
    all("rollout-back")[0].click();
    await settle();
    all("rollout-open-client")[0].click();
    await settle();
    expect(held.length).toBe(2);

    // Since the first was asked, Ben started using it: the second answer
    // comes first, and the heading, numbers, and people are all its.
    const fresh = {
      ...DENTAL,
      name: "Acme Dental",
      using: { ...DENTAL.using, using: 2, stopped: 0 },
      members: [
        person({ memberId: "1", name: "Ana", status: "using" }),
        person({ memberId: "2", name: "Ben", status: "using" }),
      ],
    };
    const stale = {
      ...DENTAL,
      name: "Acme Dental (before)",
      members: [person({ memberId: "2", name: "Ben", status: "stopped" })],
    };
    held[1](fresh);
    await settle();
    const shown = () => [
      all("rollout-client-name")[0].textContent!.trim(),
      all("rollout-using-line")[0].textContent!.trim(),
      all("rollout-person-name").map((n) => n.textContent!.trim()),
    ];
    expect(shown()).toEqual(["Acme Dental", "2 of 4 using it", ["Ana", "Ben"]]);

    // The first answer arrives late: nothing changes.
    held[0](stale);
    await settle();
    expect(shown()).toEqual(["Acme Dental", "2 of 4 using it", ["Ana", "Ben"]]);
  });

  it("says activity is a sign-in or renewal on a server without an event log, on the card and in the people", async () => {
    const noLog: RolloutSummary = {
      ...DENTAL,
      eventLog: false,
      history: { eventLog: false, keptDays: null, since: null },
    };
    await render({
      "/keykeeper/msp": MSPS,
      "/keykeeper/msp/northwind/rollout": { data: [noLog] },
      "/keykeeper/organizations/dental/rollout": {
        ...noLog,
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
    const note = () => all("rollout-group-note").map((n) => n.textContent!.trim());
    expect(note().some((n) => n.includes("signed in or renewed their sessions"))).toBe(true);
    const active = fixture.debugElement.query(By.css('[data-number="activeWeek"]'));
    expect(active.nativeElement.getAttribute("title")).toBe(
      "A device of theirs signed in or renewed its session in the last 7 days.",
    );
    all("rollout-open-client")[0].click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(note().some((n) => n.includes("signed in or renewed their sessions"))).toBe(true);
    expect(all("rollout-person-status")[0].textContent!.trim()).toBe("Using it");
    expect(all("rollout-person-last-active")[0].textContent!.trim()).toBe("today");
    expect(all("rollout-person-last-did")[0].textContent!.trim()).toBe("Action not recorded");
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
