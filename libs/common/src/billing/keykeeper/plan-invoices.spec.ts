import { KeykeeperPlanEnforced } from "./keykeeper-plan";
import {
  invoiceRows,
  KeykeeperPlanInvoice,
  listsInvoices,
  planInvoicesFrom,
} from "./plan-invoices";
import { translate } from "./plan-messages.spec-util";
import { PlanWhose } from "./plan-words";

const november: KeykeeperPlanInvoice = {
  month: "2026-11",
  seatDays: 311,
  freeDays: 0,
  freeDaysPaid: false,
  endedDays: 0,
  daysInMonth: 30,
  prorated: 10.37,
  priceCents: 150,
  amountCents: 1556,
  currency: "usd",
  state: "invoiced",
  ownFreeSeatDays: 0,
  ownFreeSeats: 0,
};

function plan(fields: Partial<KeykeeperPlanEnforced>): KeykeeperPlanEnforced {
  return {
    enforced: true,
    plan: "msp",
    state: "active",
    freeUntil: null,
    freeWhy: null,
    until: null,
    renews: true,
    endsAt: null,
    storageGb: null,
    people: null,
    coveredBy: null,
    canManage: true,
    canPay: true,
    ownersOnlyFrom: null,
    sharedItemsOpen: true,
    bankUnconfirmed: false,
    paymentNote: null,
    billingContact: null,
    ...fields,
  };
}

const pool: PlanWhose = { kind: "msp", id: "msp-1", name: "Contoso IT" };
const acme: PlanWhose = { kind: "organization", id: "org-1", name: "Acme Dental" };

describe("a plan's invoices", () => {
  it("are read as the server sent them, and one that doesn't read is left out", () => {
    expect(
      planInvoicesFrom({ invoices: [november, { ...november, state: "pending", sentAt: null }] }),
    ).toEqual([november, { ...november, state: "pending" }]);
    for (const bad of [
      { month: "2026-13" },
      { month: "November" },
      { seatDays: -1 },
      { seatDays: 1.5 },
      { prorated: "10.37" },
      { prorated: Number.NaN },
      { priceCents: null },
      { amountCents: -5 },
      { currency: "USD" },
      { currency: "dollars" },
      { state: "paid" },
      { ownFreeSeatDays: -1 },
      { ownFreeSeatDays: 1.5 },
      { ownFreeSeats: "10.00" },
      { ownFreeSeats: -1 },
      { endedDays: -1 },
      { endedDays: 2.5 },
    ] as Record<string, unknown>[]) {
      expect(planInvoicesFrom({ invoices: [{ ...november, ...bad }] })).toEqual([]);
    }
    for (const answer of [null, undefined, {}, { invoices: null }, { invoices: {} }, []]) {
      expect(planInvoicesFrom(answer)).toEqual([]);
    }
  });

  it("are listed in words: the month, its seat-days and free days, prorated seats, the price a seat, the amount, and the state", () => {
    expect(
      invoiceRows(
        [
          november,
          {
            ...november,
            month: "2026-10",
            seatDays: 120,
            freeDays: 9,
            daysInMonth: 31,
            prorated: 3.87,
            amountCents: 581,
            state: "pending",
          },
        ],
        translate,
        "en-US",
      ),
    ).toEqual([
      {
        month: "November 2026",
        seatDays: "311",
        freeDays: null,
        endedDays: null,
        prorated: "10.37",
        price: "$1.50",
        amount: "$15.56",
        state: "Invoiced",
        ownFree: null,
      },
      {
        month: "October 2026",
        seatDays: "120",
        freeDays: "9 of 31 days free",
        endedDays: null,
        prorated: "3.87",
        price: "$1.50",
        amount: "$5.81",
        state: "Being invoiced",
        ownFree: null,
      },
    ]);
    // Two decimals always, as the seat report shows them.
    expect(invoiceRows([{ ...november, prorated: 2 }], translate, "en-US")[0].prorated).toBe(
      "2.00",
    );
    // An unknown locale falls back to US English.
    expect(invoiceRows([november], translate, "not a locale")[0]).toMatchObject({
      month: "November 2026",
      amount: "$15.56",
    });
  });

  it("have an MSP's own company's free seats as a line of their own at zero, and none from an older server", () => {
    const free = { ...november, ownFreeSeatDays: 300, ownFreeSeats: 10 };
    expect(planInvoicesFrom({ invoices: [free] })).toEqual([free]);
    expect(invoiceRows([free], translate, "en-US")[0]).toMatchObject({
      seatDays: "311",
      amount: "$15.56",
      ownFree: { seatDays: "300", prorated: "10.00", price: "$0.00", amount: "$0.00" },
    });
    const older: Partial<KeykeeperPlanInvoice> = { ...november };
    delete older.ownFreeSeatDays;
    delete older.ownFreeSeats;
    expect(planInvoicesFrom({ invoices: [older] })).toEqual([november]);
  });

  it("say how many days weren't billed because the plan had ended, and none from an older server", () => {
    const ended = { ...november, seatDays: 171, freeDays: 4, endedDays: 10, prorated: 5.7 };
    expect(planInvoicesFrom({ invoices: [ended] })).toEqual([ended]);
    expect(invoiceRows([ended], translate, "en-US")[0]).toMatchObject({
      seatDays: "171",
      freeDays: "4 of 30 days free",
      endedDays: "10 days the plan had ended, not billed",
    });
    expect(invoiceRows([{ ...november, endedDays: 1 }], translate, "en-US")[0].endedDays).toBe(
      "1 day the plan had ended, not billed",
    );
    const older: Partial<KeykeeperPlanInvoice> = { ...november };
    delete older.endedDays;
    expect(planInvoicesFrom({ invoices: [older] })).toEqual([november]);
  });

  it("say days paid for by hand were already paid, and other first days free", () => {
    const answer = (freeWhy: unknown) =>
      planInvoicesFrom({ invoices: [{ ...november, freeDays: 4, freeWhy }] })[0];
    expect(answer("paid")).toMatchObject({ freeDays: 4, freeDaysPaid: true });
    expect(answer("trial").freeDaysPaid).toBe(false);
    expect(answer("offer").freeDaysPaid).toBe(false);
    expect(answer(null).freeDaysPaid).toBe(false);
    expect(answer(undefined).freeDaysPaid).toBe(false);
    expect(invoiceRows([answer("paid")], translate, "en-US")[0].freeDays).toBe(
      "4 of 30 days already paid",
    );
    expect(invoiceRows([answer("trial")], translate, "en-US")[0].freeDays).toBe(
      "4 of 30 days free",
    );
  });

  it("are listed for whoever may pay for a plan billed by the day", () => {
    expect(listsInvoices(plan({}), pool)).toBe(true);
    expect(listsInvoices(plan({ plan: "business" }), acme)).toBe(true);
    expect(listsInvoices(plan({ canPay: false }), pool)).toBe(false);
    expect(listsInvoices(plan({ canManage: false }), pool)).toBe(false);
    expect(listsInvoices(plan({ plan: "families" }), acme)).toBe(false);
    expect(
      listsInvoices(
        plan({ plan: "business", coveredBy: { id: "msp-1", name: "Contoso IT" } }),
        acme,
      ),
    ).toBe(false);
  });
});
