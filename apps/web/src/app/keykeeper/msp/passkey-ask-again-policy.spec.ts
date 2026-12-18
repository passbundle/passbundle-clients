import { KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY } from "@bitwarden/admin-console/common";

import { sitesData, sitesOf, withPasskeyAskAgain } from "./passkey-ask-again-policy";

// Keykeeper: "Ask again before a passkey sign-in" as an MSP's default (DESIGN.md, "Asking again
// before a passkey sign-in (D38)"): its one option is the sites it covers.
describe("the MSP default for asking again before a passkey sign-in", () => {
  it("sends the sites that aren't blank, and nothing for every site or when it's off", () => {
    expect(sitesData(true, "bank.test\n\n  mail.test  \n")).toEqual({
      sites: ["bank.test", "mail.test"],
    });
    expect(sitesData(true, "  \n")).toBeNull();
    expect(sitesData(false, "bank.test")).toBeNull();
  });

  it("reads a default's sites, and none from anything else", () => {
    expect(sitesOf({ sites: ["bank.test", 7] })).toEqual(["bank.test"]);
    expect(sitesOf(null)).toEqual([]);
    expect(sitesOf({ offer: true })).toEqual([]);
  });

  it("is offered only where the server offers it", () => {
    expect(withPasskeyAskAgain([], [1003])).toEqual([]);
    const [form] = withPasskeyAskAgain([], [KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY]);
    expect(form.type).toBe(KEYKEEPER_PASSKEY_ASK_AGAIN_POLICY);
    expect(form.name).toBe("keykeeperPasskeyAskAgainPolicy");
  });
});
