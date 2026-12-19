import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";

import { MspClient } from "./msp-api.service";
import { clientPerkLine } from "./msp-client-perk";

/** Noon UTC, so the date is the same in any time zone the tests run in. */
const MARCH_1_2028 = "2028-03-01T12:00:00.000000Z";

const i18n = {
  t: (key: string, ...values: (string | number | undefined)[]) =>
    translate(key, ...values.filter((v) => v !== undefined).map(String)),
  translationLocale: "en-US",
};

function client(perk: unknown): MspClient {
  return {
    id: "org-1",
    name: "Rivera family",
    createdAt: "2026-12-01T12:00:00.000000Z",
    preset: null,
    members: { confirmed: 6, accepted: 0, invited: 0, revoked: 0 },
    you: null,
    perk: perk as MspClient["perk"],
  };
}

// Keykeeper: a client's perk on its row in the MSP console (DESIGN.md, "Perks,
// referral codes and the price lock", "Words on each screen").
describe("a client's perk in the MSP console", () => {
  it("says a perk from a code", () => {
    expect(
      clientPerkLine(
        client({ perk: "families", code: "FAMILY", from: "code", endsAt: null, family: null }),
        i18n,
      ),
    ).toBe("Free for life, from FAMILY");
  });

  it("says a perk given by hand, and one with an end date", () => {
    expect(
      clientPerkLine(
        client({ perk: "families", code: null, from: "owner", endsAt: null, family: null }),
        i18n,
      ),
    ).toBe("Free for life");
    const until = new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(
      new Date(MARCH_1_2028),
    );
    expect(
      clientPerkLine(
        client({ perk: "families", code: "FAMILY", from: "code", endsAt: MARCH_1_2028 }),
        i18n,
      ),
    ).toBe(`Free until ${until}, from FAMILY`);
  });

  it("says nothing for a client with no perk, or a server that doesn't send one", () => {
    expect(clientPerkLine(client(null), i18n)).toBeNull();
    expect(clientPerkLine(client(undefined), i18n)).toBeNull();
    expect(clientPerkLine(client({ perk: "platinum" }), i18n)).toBeNull();
  });
});
