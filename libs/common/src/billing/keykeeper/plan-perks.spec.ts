import { keykeeperPlanFrom } from "./keykeeper-plan";
import { keykeeperPerkFrom, keykeeperPriceLockFrom } from "./plan-perks";

/** `keykeeperPlan` as the server sends it to a person with Premium free for life. */
const fromServer = {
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
};

describe("a perk and a price lock in keykeeperPlan", () => {
  it("carries both, as the server sent them, for whoever manages the plan", () => {
    const plan = keykeeperPlanFrom({
      ...fromServer,
      perk: { perk: "premium", code: "FOUNDERS", from: "code", endsAt: null, family: null },
      priceLock: {
        plan: "premium",
        amountCents: 1500,
        currency: "usd",
        interval: "year",
        seatPrices: false,
        lockedAt: "2026-12-16T12:00:00.000000Z",
        from: "firstYear",
      },
    });

    expect(plan).toMatchObject({
      perk: { perk: "premium", code: "FOUNDERS", from: "code", endsAt: null, family: null },
      priceLock: {
        plan: "premium",
        amountCents: 1500,
        currency: "usd",
        interval: "year",
        seatPrices: false,
        lockedAt: "2026-12-16T12:00:00.000000Z",
        from: "firstYear",
      },
    });
  });

  it("leaves both out where the server sends none, as a plan read before there were perks", () => {
    for (const value of [fromServer, { ...fromServer, perk: null, priceLock: null }]) {
      const plan = keykeeperPlanFrom(value);
      expect(plan).not.toHaveProperty("perk");
      expect(plan).not.toHaveProperty("priceLock");
    }
  });

  it("reads the same after it's kept and read back", () => {
    const plan = keykeeperPlanFrom({
      ...fromServer,
      perk: {
        perk: "families",
        code: null,
        from: "owner",
        endsAt: "2028-03-01T12:00:00.000000Z",
        family: { id: "org-1", name: "Rivera family" },
      },
      priceLock: { plan: "business", seatPrices: true, from: "owner" },
    });

    expect(keykeeperPlanFrom(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
  });

  it("reads a perk's family, and none it doesn't understand", () => {
    expect(
      keykeeperPerkFrom({
        perk: "families",
        code: "FAMILY",
        from: "code",
        endsAt: null,
        family: { id: "org-1", name: "Rivera family" },
      }),
    ).toEqual({
      perk: "families",
      code: "FAMILY",
      from: "code",
      endsAt: null,
      family: { id: "org-1", name: "Rivera family" },
    });
    expect(keykeeperPerkFrom({ perk: "platinum", code: "X" })).toBeNull();
    expect(keykeeperPerkFrom("premium")).toBeNull();
    expect(
      keykeeperPerkFrom({ perk: "premium", code: "", from: "magic", endsAt: "soon", family: 1 }),
    ).toEqual({ perk: "premium", code: null, from: null, endsAt: null, family: null });
  });

  it("reads a price lock with no price yet, and leaves out what it doesn't understand", () => {
    expect(
      keykeeperPriceLockFrom({
        plan: "families",
        amountCents: null,
        currency: null,
        interval: null,
        seatPrices: false,
        lockedAt: null,
        from: "code",
      }),
    ).toEqual({
      plan: "families",
      amountCents: null,
      currency: null,
      interval: null,
      seatPrices: false,
      lockedAt: null,
      from: "code",
    });
    expect(
      keykeeperPriceLockFrom({
        plan: "free",
        amountCents: 12.5,
        currency: "dollars",
        interval: "week",
        seatPrices: "yes",
        lockedAt: 5,
        from: "luck",
      }),
    ).toEqual({
      plan: null,
      amountCents: null,
      currency: null,
      interval: null,
      seatPrices: false,
      lockedAt: null,
      from: null,
    });
    expect(keykeeperPriceLockFrom(null)).toBeNull();
  });
});
