// Keykeeper: a client's perk on its row in the MSP console (DESIGN.md, "Perks,
// referral codes and the price lock", "Words on each screen"): "Free for life,
// from FAMILY". A client the MSP's pool covers takes the pool's plan, and its
// perk waits until it isn't covered; the server says which, and the console
// only shows the perk the server sent.
import { perkLine } from "@bitwarden/common/billing/keykeeper/plan-perk-words";
import { keykeeperPerkFrom } from "@bitwarden/common/billing/keykeeper/plan-perks";
import { dateInWords, translateWith } from "@bitwarden/common/billing/keykeeper/plan-words";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { MspClient } from "./msp-api.service";

/** The client's perk in words, or null when it has none. */
export function clientPerkLine(
  client: MspClient,
  i18n: Pick<I18nService, "t" | "translationLocale">,
): string | null {
  const perk = keykeeperPerkFrom(client.perk);
  if (perk == null) {
    return null;
  }
  return perkLine(
    perk,
    { kind: "organization", id: client.id, name: client.name },
    translateWith(i18n),
    dateInWords(i18n.translationLocale),
  );
}
