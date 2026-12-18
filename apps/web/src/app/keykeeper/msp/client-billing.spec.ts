import { mock } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { translateWith } from "@bitwarden/common/billing/keykeeper/plan-words";

import {
  billingChange,
  billingLabel,
  billingSaved,
  payerOf,
  payerWords,
  setClientBilling,
  showsBilling,
} from "./client-billing";

/** As the app translates: with three values at most, whatever a message is given. */
const t = translateWith({
  t: (key, ...values) => translate(key, ...values.filter((v) => v != null).map(String)),
});

describe("who pays for a client", () => {
  it("reads the server's setting, and nothing where there's no such choice", () => {
    expect(payerOf({ clientPays: false })).toBe("pool");
    expect(payerOf({ clientPays: true })).toBe("client");
    // A server that doesn't enforce plans, and an older one.
    expect(payerOf({ clientPays: null })).toBeNull();
    expect(payerOf({})).toBeNull();
  });

  it("shows the choice to the MSP's admins only, where the server has it", () => {
    expect(showsBilling("admin", { clientPays: false })).toBe(true);
    expect(showsBilling("admin", { clientPays: true })).toBe(true);
    expect(showsBilling("technician", { clientPays: false })).toBe(false);
    expect(showsBilling("admin", { clientPays: null })).toBe(false);
    expect(showsBilling("admin", {})).toBe(false);
  });

  it("names the choice and its options", () => {
    expect(billingLabel("Acme Dental", t)).toBe("Who pays for Acme Dental");
    expect(payerWords("pool", t)).toBe("Billed to our pool");
    expect(payerWords("client", t)).toBe("The client pays directly");
  });

  it("says before a change what it means, and that the client's owners see it", () => {
    expect(billingChange("Acme Dental", "client", t)).toEqual({
      title: "Have Acme Dental pay directly?",
      content:
        "From now, Acme Dental pays for PassBundle itself: its own owners see its plan and pay for it on its Plan page, and its seats leave your pool from today's count. If it has never had a plan of its own, its 30-day trial starts now. If it has one, that plan applies as it stands, and if it has ended, nothing new can be added to Acme Dental until its owners pay. Acme Dental's owners can see this change.",
      accept: "Have it pay directly",
    });
    expect(billingChange("Acme Dental", "pool", t)).toEqual({
      title: "Bill Acme Dental to your pool?",
      content:
        "From now, your pool covers Acme Dental, as it covers a client you add: its seats count in your pool from today's count, and its own owners stop paying for it. A plan it has of its own stays as it is, unused while your pool covers it. Acme Dental's owners can see this change.",
      accept: "Bill it to our pool",
    });
  });

  it("says what was saved", () => {
    expect(billingSaved("Acme Dental", "client", t)).toBe(
      "Acme Dental pays for PassBundle directly now.",
    );
    expect(billingSaved("Acme Dental", "pool", t)).toBe("Acme Dental is billed to your pool now.");
  });

  it("asks the server for one client, by the MSP's id and the organization's", async () => {
    const api = mock<ApiService>();
    await setClientBilling(api, "msp-1", "org-1", "client");
    await setClientBilling(api, "msp-1", "org-1", "pool");
    expect(api.send.mock.calls).toEqual([
      ["PUT", "/keykeeper/msp/msp-1/clients/org-1/billing", { clientPays: true }, true, false],
      ["PUT", "/keykeeper/msp/msp-1/clients/org-1/billing", { clientPays: false }, true, false],
    ]);
  });
});
