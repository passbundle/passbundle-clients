/**
 * Keykeeper: a perk and a price lock in words, for the Plan page and a
 * client's row in the MSP console (DESIGN.md, "Perks, referral codes and the
 * price lock", "Words on each screen"). Everything is read from what the
 * server sent; the values are message keys in brand/messages.en.json.
 */
import { KeykeeperPlanEnforced } from "./keykeeper-plan";
import { KeykeeperPerk, KeykeeperPriceLock } from "./plan-perks";
import { DateInWords, PlanWhose, Translate } from "./plan-words";

/**
 * A perk's line: "Free for life, from FAMILY", "Free for life" (given by
 * hand), or "Free until March 1, 2028, from FAMILY". A person's own Families
 * perk says which family it covers, or how to make one while there's none.
 */
export function perkLine(
  perk: KeykeeperPerk,
  whose: PlanWhose,
  t: Translate,
  date: DateInWords,
): string {
  const until = perk.endsAt == null ? null : date(perk.endsAt);
  const code = perk.code;

  if (perk.perk === "families" && whose.kind === "person") {
    const family = perk.family?.name ?? null;
    if (family == null) {
      if (until == null) {
        return code == null
          ? t("keykeeperPerkFamiliesForYou")
          : t("keykeeperPerkFamiliesForYouFrom", code);
      }
      return code == null
        ? t("keykeeperPerkFamiliesForYouUntil", until)
        : t("keykeeperPerkFamiliesForYouUntilFrom", until, code);
    }
    if (until == null) {
      return code == null
        ? t("keykeeperPerkFamiliesFor", family)
        : t("keykeeperPerkFamiliesForFrom", family, code);
    }
    return code == null
      ? t("keykeeperPerkFamiliesForUntil", until, family)
      : t("keykeeperPerkFamiliesForUntilFrom", until, family, code);
  }

  if (until == null) {
    return code == null ? t("keykeeperPerkFreeForLife") : t("keykeeperPerkFreeForLifeFrom", code);
  }
  return code == null
    ? t("keykeeperPerkFreeUntil", until)
    : t("keykeeperPerkFreeUntilFrom", until, code);
}

/**
 * A locked amount: US dollars as "$15", or "$1.50" when there are cents;
 * any other currency as the amount and its code, "15.00 EUR".
 */
export function lockedAmount(cents: number, currency: string | null): string {
  const units = Math.floor(cents / 100);
  const rest = cents % 100;
  const withCents = `${units}.${String(rest).padStart(2, "0")}`;
  if (currency == null) {
    return withCents;
  }
  if (currency.toLowerCase() === "usd") {
    return rest === 0 ? `$${units}` : `$${withCents}`;
  }
  return `${withCents} ${currency.toUpperCase()}`;
}

/**
 * A price lock's line: "Your price is locked: $15 a year, for life", "Your
 * seat prices are locked for life" for a plan billed by the day, or "Your
 * price will be locked for life when you first pay." while it has no price.
 */
export function priceLockLine(lock: KeykeeperPriceLock, t: Translate): string {
  if (lock.seatPrices) {
    return t("keykeeperPriceLockSeatPrices");
  }
  if (lock.amountCents == null) {
    return t("keykeeperPriceLockWhenYouPay");
  }
  const amount = lockedAmount(lock.amountCents, lock.currency);
  let price = amount;
  if (lock.interval === "year") {
    price = t("keykeeperPriceLockAYear", amount);
  } else if (lock.interval === "month") {
    price = t("keykeeperPriceLockAMonth", amount);
  }
  return t("keykeeperPriceLocked", price);
}

/** The Plan page's lines for a perk and a price lock, each null where there's none. */
export type PlanPerkWords = { perk: string | null; priceLock: string | null };

export function planPerkWords(
  plan: KeykeeperPlanEnforced,
  whose: PlanWhose,
  t: Translate,
  date: DateInWords,
): PlanPerkWords {
  return {
    perk: plan.perk == null ? null : perkLine(plan.perk, whose, t, date),
    priceLock: plan.priceLock == null ? null : priceLockLine(plan.priceLock, t),
  };
}
