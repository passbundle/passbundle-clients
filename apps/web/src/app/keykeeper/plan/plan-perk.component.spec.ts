import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { mock } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { KeykeeperPlanEnforced } from "@bitwarden/common/billing/keykeeper/keykeeper-plan";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { KeykeeperPerk, KeykeeperPriceLock } from "@bitwarden/common/billing/keykeeper/plan-perks";
import { PlanWhose } from "@bitwarden/common/billing/keykeeper/plan-words";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ToastService } from "@bitwarden/components";

import { KeykeeperPlanViewComponent } from "./plan-view.component";

/** Noon UTC, so the date is the same in any time zone the tests run in. */
const MARCH_1_2028 = "2028-03-01T12:00:00.000000Z";
const MARCH_1_2028_IN_WORDS = new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(
  new Date(MARCH_1_2028),
);

function plan(fields: Partial<KeykeeperPlanEnforced>): KeykeeperPlanEnforced {
  return {
    enforced: true,
    plan: "premium",
    state: "active",
    freeUntil: null,
    freeWhy: null,
    until: null,
    renews: null,
    endsAt: null,
    storageGb: 5,
    people: null,
    coveredBy: null,
    canManage: true,
    canPay: false,
    ownersOnlyFrom: null,
    sharedItemsOpen: true,
    ...fields,
  };
}

function perk(fields: Partial<KeykeeperPerk>): KeykeeperPerk {
  return { perk: "premium", code: null, from: "owner", endsAt: null, family: null, ...fields };
}

function lock(fields: Partial<KeykeeperPriceLock>): KeykeeperPriceLock {
  return {
    plan: "premium",
    amountCents: null,
    currency: null,
    interval: null,
    seatPrices: false,
    lockedAt: null,
    from: "firstYear",
    ...fields,
  };
}

const person: PlanWhose = { kind: "person" };
const family: PlanWhose = { kind: "organization", id: "org-1", name: "Rivera family" };

// Keykeeper: a perk and a price lock on the Plan page, under the plan's state
// (DESIGN.md, "Perks, referral codes and the price lock", "Words on each screen").
describe("the Plan page's perk and price lock", () => {
  let fixture: ComponentFixture<KeykeeperPlanViewComponent>;

  async function render(p: KeykeeperPlanEnforced, whose: PlanWhose = person) {
    await TestBed.configureTestingModule({
      imports: [KeykeeperPlanViewComponent],
      providers: [
        { provide: ApiService, useValue: mock<ApiService>() },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        {
          provide: I18nService,
          useValue: {
            t: (key: string, ...values: string[]) =>
              key.startsWith("keykeeper") ? translate(key, ...values) : key,
            translationLocale: "en-US",
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperPlanViewComponent);
    fixture.componentRef.setInput("plan", p);
    fixture.componentRef.setInput("whose", whose);
    fixture.detectChanges();
  }

  const text = (testId: string) =>
    fixture.debugElement
      .queryAll(By.css(`[data-testid="${testId}"]`))
      .map((e) => (e.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ").trim());
  const button = () => fixture.debugElement.query(By.css('[data-testid="keykeeper-plan-button"]'));

  it.each<[string, KeykeeperPerk, PlanWhose, string]>([
    [
      "Premium from a code",
      perk({ code: "FOUNDERS", from: "code" }),
      person,
      "Free for life, from FOUNDERS",
    ],
    ["Premium given by hand", perk({}), person, "Free for life"],
    [
      "a perk with an end date",
      perk({ code: "FAMILY", from: "code", endsAt: MARCH_1_2028 }),
      person,
      `Free until ${MARCH_1_2028_IN_WORDS}, from FAMILY`,
    ],
    [
      "a family's Families, from a code",
      perk({ perk: "families", code: "FAMILY", from: "code" }),
      family,
      "Free for life, from FAMILY",
    ],
    [
      "a person's Families before they've made a family",
      perk({ perk: "families", code: "FAMILY", from: "code" }),
      person,
      "Families is free for life for you, from FAMILY. Make your family with New organization, then A family or a group.",
    ],
    [
      "a person's Families once it covers their family",
      perk({
        perk: "families",
        code: "FAMILY",
        from: "code",
        family: { id: "org-1", name: "Rivera family" },
      }),
      person,
      "Families is free for life for Rivera family, from FAMILY.",
    ],
  ])("says %s under the plan's state, with no button", async (_name, p, whose, line) => {
    await render(plan({ plan: p.perk, perk: p }), whose);

    expect(text("keykeeper-plan-status")).toEqual(["Active"]);
    expect(text("keykeeper-plan-perk")).toEqual([line]);
    expect(text("keykeeper-plan-price-lock")).toEqual([]);
    expect(button()).toBeNull();
  });

  it.each<[string, KeykeeperPriceLock, string]>([
    [
      "a price paid a year at a time",
      lock({ amountCents: 1500, currency: "usd", interval: "year" }),
      "Your price is locked: $15 a year, for life",
    ],
    [
      "a price with cents, paid a month at a time",
      lock({ amountCents: 150, currency: "usd", interval: "month" }),
      "Your price is locked: $1.50 a month, for life",
    ],
    [
      "a price in another currency",
      lock({ amountCents: 1500, currency: "eur", interval: "year" }),
      "Your price is locked: 15.00 EUR a year, for life",
    ],
    [
      "a plan billed by the day",
      lock({ plan: "business", seatPrices: true }),
      "Your seat prices are locked for life",
    ],
    [
      "a lock with no price yet",
      lock({}),
      "Your price will be locked for life when you first pay.",
    ],
  ])("says %s", async (_name, l, line) => {
    await render(plan({ priceLock: l }));

    expect(text("keykeeper-plan-price-lock")).toEqual([line]);
    expect(text("keykeeper-plan-perk")).toEqual([]);
  });

  it("says both a perk and a price lock where the server sent both", async () => {
    await render(
      plan({
        perk: perk({ code: "FOUNDERS", from: "code" }),
        priceLock: lock({ amountCents: 1500, currency: "usd", interval: "year" }),
      }),
    );

    expect(text("keykeeper-plan-perk")).toEqual(["Free for life, from FOUNDERS"]);
    expect(text("keykeeper-plan-price-lock")).toEqual([
      "Your price is locked: $15 a year, for life",
    ]);
  });

  it("says neither where the server sent none, as for someone who doesn't manage the plan", async () => {
    await render(plan({ canManage: false }));

    expect(text("keykeeper-plan-perk")).toEqual([]);
    expect(text("keykeeper-plan-price-lock")).toEqual([]);
  });
});
