import * as fs from "node:fs";
import * as path from "node:path";

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { FileDownloadService } from "@bitwarden/common/platform/abstractions/file-download/file-download.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DialogService, ToastService } from "@bitwarden/components";

import { MspSeats } from "./msp-seats";
import { KeykeeperMspSeatsComponent } from "./msp-seats.component";

/** Upstream's English messages in the web vault. */
const upstream: Record<string, { message: string }> = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../locales/en/messages.json"), "utf8"),
);

/**
 * Ours from brand/messages.en.json and upstream's from the web vault's own
 * messages. A key that isn't there fails: the app would show nothing for it.
 */
const keykeeperI18n = {
  t: (key: string, ...values: string[]) => {
    if (key.startsWith("keykeeper")) {
      return translate(key, ...values);
    }
    if (upstream[key] == null) {
      throw new Error(`The web vault has no message "${key}"`);
    }
    return upstream[key].message;
  },
  translationLocale: "en-US",
};

const month: MspSeats = {
  month: "2026-12",
  thisMonth: true,
  months: ["2026-12"],
  daysInMonth: 31,
  through: "2026-12-10",
  clients: [
    {
      id: "n",
      name: "Northwind",
      current: true,
      seatDays: 80,
      prorated: 2.58,
      most: 8,
      today: 8,
      markCounts: true,
    },
    {
      id: "a",
      name: "Acme Dental",
      current: true,
      seatDays: 600,
      prorated: 19.35,
      most: 60,
      today: 60,
      markCounts: false,
    },
  ],
  totals: { seatDays: 680, prorated: 21.94, most: 68, today: 68 },
};

const withOwnCompany: MspSeats = {
  ...month,
  ownCompany: {
    id: "n",
    name: "Northwind",
    counts: true,
    seatsNeeded: 50,
    ratio: 5,
    freeDays: 0,
    otherSeats: 19.35,
    otherSeatsExpected: 60,
    seats: 2.58,
    freeSeats: 0,
  },
};

describe("KeykeeperMspSeatsComponent, an MSP's own company", () => {
  let fixture: ComponentFixture<KeykeeperMspSeatsComponent>;
  let api: MockProxy<ApiService>;
  let dialogs: MockProxy<DialogService>;
  let toasts: MockProxy<ToastService>;
  let changed: jest.Mock;

  afterEach(() => TestBed.resetTestingModule());

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(seats: MspSeats) {
    api = mock<ApiService>();
    api.send.mockResolvedValue(seats);
    dialogs = mock<DialogService>();
    toasts = mock<ToastService>();
    changed = jest.fn();
    await TestBed.configureTestingModule({
      imports: [KeykeeperMspSeatsComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: ToastService, useValue: toasts },
        { provide: FileDownloadService, useValue: mock<FileDownloadService>() },
        { provide: I18nService, useValue: keykeeperI18n },
      ],
    })
      // SharedModule brings a DialogService of its own.
      .overrideProvider(DialogService, { useValue: dialogs })
      .compileComponents();
    fixture = TestBed.createComponent(KeykeeperMspSeatsComponent);
    fixture.componentRef.setInput("mspId", "msp-1");
    fixture.componentInstance.changed.subscribe(changed);
    await settle();
  }

  const page = () => fixture.nativeElement as HTMLElement;
  const line = () => page().querySelector('[data-testid="msp-seats-own-company"]');
  const form = () => page().querySelector("form");
  const select = () => form()!.querySelector("select")!;
  const writes = () => api.send.mock.calls.filter((call) => call[0] !== "GET");

  async function choose(id: string) {
    select().value = id;
    select().dispatchEvent(new Event("change"));
    form()!.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle();
  }

  it("says nothing, and offers nothing, where the server doesn't have this", async () => {
    await render(month);
    expect(page().querySelector('[data-testid="msp-seats-Northwind"]')).not.toBeNull();
    expect(line()).toBeNull();
    expect(form()).toBeNull();
  });

  it("says which clients pay directly, whose seats aren't in the pool", async () => {
    await render({
      ...month,
      clients: [
        month.clients[0],
        { ...month.clients[1], seatDays: 0, prorated: 0, most: 0, today: 0, paysDirectly: true },
      ],
    });
    const row = (name: string) => page().querySelector(`[data-testid="msp-seats-${name}"]`)!;
    expect(
      row("Acme Dental")
        .querySelector('[data-testid="msp-seats-pays-directly"]')
        ?.textContent?.trim(),
    ).toBe("(pays directly, so none of its seats are in your pool)");
    expect(row("Northwind").querySelector('[data-testid="msp-seats-pays-directly"]')).toBeNull();
  });

  it("shows the line and the client marked now, with none and each client to choose", async () => {
    await render(withOwnCompany);
    expect(line()!.textContent).toContain(
      "Your other clients come to 19.35 seats so far in December, of the 50 needed.",
    );
    expect(select().value).toBe("n");
    expect([...select().options].map((o) => [o.value, o.textContent!.trim()])).toEqual([
      ["", "None"],
      ["n", "Northwind"],
      ["a", "Acme Dental"],
    ]);
    // Nothing to save: nothing is asked or sent.
    await choose("n");
    expect(dialogs.openSimpleDialog).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("says what a change means first, and changes nothing unless they agree", async () => {
    await render(withOwnCompany);
    dialogs.openSimpleDialog.mockResolvedValue(false);
    await choose("a");
    expect(dialogs.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Make Acme Dental your own company?",
        content: expect.stringContaining(
          "Changing it partway through December means neither Northwind nor Acme Dental is free this month",
        ),
      }),
    );
    expect(writes()).toEqual([]);
    expect(select().value).toBe("n");
    expect(changed).not.toHaveBeenCalled();
  });

  it("marks a client, or clears the mark, once they agree, and reads the month again", async () => {
    const changes: [string, unknown[], string][] = [
      [
        "a",
        ["PUT", "/keykeeper/msp/msp-1/own-company", { organizationId: "a" }, true, false],
        "Acme Dental is now your own company",
      ],
      [
        "",
        ["DELETE", "/keykeeper/msp/msp-1/own-company", null, true, false],
        "No client is your own company now",
      ],
    ];
    for (const [id, write, message] of changes) {
      TestBed.resetTestingModule();
      await render(withOwnCompany);
      dialogs.openSimpleDialog.mockResolvedValue(true);
      const reads = () => api.send.mock.calls.filter((call) => call[0] === "GET").length;
      const before = reads();
      await choose(id);
      expect(writes()).toEqual([write]);
      expect(toasts.showToast).toHaveBeenCalledWith({ variant: "success", message });
      expect(changed).toHaveBeenCalledTimes(1);
      expect(reads()).toBe(before + 1);
    }
  });

  it("says why the server refused, and shows the client that's still marked", async () => {
    await render(withOwnCompany);
    dialogs.openSimpleDialog.mockResolvedValue(true);
    api.send.mockRejectedValue(new Error("Refused"));
    await choose("a");
    expect(toasts.showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }));
    expect(select().value).toBe("n");
    expect(changed).not.toHaveBeenCalled();
  });
});
