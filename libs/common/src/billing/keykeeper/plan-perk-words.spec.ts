import { KeykeeperPlanEnforced } from "./keykeeper-plan";
import { date, translate } from "./plan-messages.spec-util";
import { lockedAmount, perkLine, planPerkWords, priceLockLine } from "./plan-perk-words";
import { KeykeeperPerk, KeykeeperPriceLock } from "./plan-perks";
import { PlanWhose } from "./plan-words";

/** Noon UTC, so the date is the same in any time zone. */
const MARCH_1_2028 = "2028-03-01T12:00:00.000000Z";

const person: PlanWhose = { kind: "person" };
const family: PlanWhose = { kind: "organization", id: "org-1", name: "Rivera family" };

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

describe("a perk in words", () => {
  it.each<[string, KeykeeperPerk, string]>([
    ["from a code", perk({ code: "FAMILY", from: "code" }), "Free for life, from FAMILY"],
    ["by hand", perk({}), "Free for life"],
    [
      "with an end date, from a code",
      perk({ code: "FAMILY", from: "code", endsAt: MARCH_1_2028 }),
      "Free until March 1, 2028, from FAMILY",
    ],
    ["with an end date, by hand", perk({ endsAt: MARCH_1_2028 }), "Free until March 1, 2028"],
  ])("says Premium's perk %s", (_name, p, line) => {
    expect(perkLine(p, person, translate, date)).toBe(line);
  });

  it("says a family's Families perk as any other, on the family's own Plan page", () => {
    expect(
      perkLine(perk({ perk: "families", code: "FAMILY", from: "code" }), family, translate, date),
    ).toBe("Free for life, from FAMILY");
  });

  it.each<[string, KeykeeperPerk, string]>([
    [
      "before they've made a family",
      perk({ perk: "families", code: "FAMILY", from: "code" }),
      "Families is free for life for you, from FAMILY. Make your family with New organization, then A family or a group.",
    ],
    [
      "once it covers their family",
      perk({
        perk: "families",
        code: "FAMILY",
        from: "code",
        family: { id: "org-1", name: "Rivera family" },
      }),
      "Families is free for life for Rivera family, from FAMILY.",
    ],
    [
      "given by hand, before they've made a family",
      perk({ perk: "families" }),
      "Families is free for life for you. Make your family with New organization, then A family or a group.",
    ],
    [
      "given by hand, once it covers their family",
      perk({ perk: "families", family: { id: "org-1", name: "Rivera family" } }),
      "Families is free for life for Rivera family.",
    ],
    [
      "with an end date, before they've made a family",
      perk({ perk: "families", code: "FAMILY", from: "code", endsAt: MARCH_1_2028 }),
      "Families is free until March 1, 2028 for you, from FAMILY. Make your family with New organization, then A family or a group.",
    ],
    [
      "with an end date, by hand, before they've made a family",
      perk({ perk: "families", endsAt: MARCH_1_2028 }),
      "Families is free until March 1, 2028 for you. Make your family with New organization, then A family or a group.",
    ],
    [
      "with an end date, once it covers their family",
      perk({
        perk: "families",
        code: "FAMILY",
        from: "code",
        endsAt: MARCH_1_2028,
        family: { id: "org-1", name: "Rivera family" },
      }),
      "Families is free until March 1, 2028 for Rivera family, from FAMILY.",
    ],
    [
      "with an end date, by hand, once it covers their family",
      perk({
        perk: "families",
        endsAt: MARCH_1_2028,
        family: { id: "org-1", name: "Rivera family" },
      }),
      "Families is free until March 1, 2028 for Rivera family.",
    ],
  ])("says a person's own Families perk %s", (_name, p, line) => {
    expect(perkLine(p, person, translate, date)).toBe(line);
  });
});

describe("a price lock in words", () => {
  it.each<[number, string | null, string]>([
    [1500, "usd", "$15"],
    [150, "usd", "$1.50"],
    [1999, "USD", "$19.99"],
    [1500, "eur", "15.00 EUR"],
    [105, "gbp", "1.05 GBP"],
    [1500, null, "15.00"],
  ])("says %i cents in %s as %s", (cents, currency, words) => {
    expect(lockedAmount(cents, currency)).toBe(words);
  });

  it.each<[string, KeykeeperPriceLock, string]>([
    [
      "a price paid a year at a time",
      lock({ amountCents: 1500, currency: "usd", interval: "year" }),
      "Your price is locked: $15 a year, for life",
    ],
    [
      "a price paid a month at a time",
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
  ])("says %s", (_name, l, line) => {
    expect(priceLockLine(l, translate)).toBe(line);
  });
});

describe("the Plan page's perk and price lock", () => {
  const plan = (fields: Partial<KeykeeperPlanEnforced>): KeykeeperPlanEnforced => ({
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
  });

  it("says both where the server sent both", () => {
    expect(
      planPerkWords(
        plan({
          perk: perk({ code: "FOUNDERS", from: "code" }),
          priceLock: lock({ amountCents: 1500, currency: "usd", interval: "year" }),
        }),
        person,
        translate,
        date,
      ),
    ).toEqual({
      perk: "Free for life, from FOUNDERS",
      priceLock: "Your price is locked: $15 a year, for life",
    });
  });

  it("says nothing where the server sent neither", () => {
    expect(planPerkWords(plan({}), person, translate, date)).toEqual({
      perk: null,
      priceLock: null,
    });
  });
});
