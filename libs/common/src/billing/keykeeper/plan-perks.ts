/**
 * Keykeeper: a perk and a price lock, as the server tells them in
 * `keykeeperPlan` (the sync and `GET /api/keykeeper/plan`) to whoever manages
 * the plan, and a client's perk in the MSP console (DESIGN.md, "Perks,
 * referral codes and the price lock"). Nothing here works out what a perk
 * gives: the server's one function reads a perk before the plan's own row,
 * and this only carries what it said.
 */

/** Premium free for life (a person's), or Families free for life (a family's, or a person's until they make one). */
export type KeykeeperPerk = {
  perk: "premium" | "families";
  /** The perk code's text when one gave it ("FAMILY"); null when the owner gave it by hand. */
  code: string | null;
  /** Where it came from: a code, or the owner by hand. Null for anything else. */
  from: "code" | "owner" | null;
  /** When it ends; null for life. */
  endsAt: string | null;
  /**
   * A person's own Families perk only: the family it covers, or null until
   * they make one with New organization, A family or a group.
   */
  family: { id: string; name: string } | null;
};

/** A price that never goes up: a plan's price paid a year or a month at a time, or a plan's seat prices. */
export type KeykeeperPriceLock = {
  plan: "premium" | "families" | "business" | "msp" | null;
  /** The locked price, in cents; null until the first payment sets it. */
  amountCents: number | null;
  /** The locked price's currency, as the provider names it ("usd"). */
  currency: string | null;
  interval: "year" | "month" | null;
  /** A plan billed by the day: its seat prices are what's locked. */
  seatPrices: boolean;
  lockedAt: string | null;
  from: "firstYear" | "code" | "owner" | null;
};

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null =>
  values.includes(value as T) ? (value as T) : null;

function dateOrNull(value: unknown): string | null {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function familyOrNull(value: unknown): { id: string; name: string } | null {
  if (value == null || typeof value !== "object") {
    return null;
  }
  const { id, name } = value as { id?: unknown; name?: unknown };
  return typeof id === "string" && typeof name === "string" && name.trim() !== ""
    ? { id, name }
    : null;
}

/** A perk as the server sent it, or null for none or one this code doesn't understand. */
export function keykeeperPerkFrom(value: unknown): KeykeeperPerk | null {
  if (value == null || typeof value !== "object") {
    return null;
  }
  const v = value as Record<string, unknown>;
  const perk = oneOf(["premium", "families"] as const, v.perk);
  if (perk == null) {
    return null;
  }
  return {
    perk,
    code: textOrNull(v.code),
    from: oneOf(["code", "owner"] as const, v.from),
    endsAt: dateOrNull(v.endsAt),
    family: familyOrNull(v.family),
  };
}

/** A price lock as the server sent it, or null for none or one this code doesn't understand. */
export function keykeeperPriceLockFrom(value: unknown): KeykeeperPriceLock | null {
  if (value == null || typeof value !== "object") {
    return null;
  }
  const v = value as Record<string, unknown>;
  const amountCents =
    typeof v.amountCents === "number" && Number.isInteger(v.amountCents) && v.amountCents >= 0
      ? v.amountCents
      : null;
  return {
    plan: oneOf(["premium", "families", "business", "msp"] as const, v.plan),
    amountCents,
    currency:
      typeof v.currency === "string" && /^[a-z]{3}$/i.test(v.currency)
        ? v.currency.toLowerCase()
        : null,
    interval: oneOf(["year", "month"] as const, v.interval),
    seatPrices: v.seatPrices === true,
    lockedAt: dateOrNull(v.lockedAt),
    from: oneOf(["firstYear", "code", "owner"] as const, v.from),
  };
}

/**
 * The perk and the price lock of `keykeeperPlan`, each left out where the
 * server sent none (it sends them only to whoever manages the plan), so a
 * plan without them reads as it did before there were perks.
 */
export function perksFrom(value: Record<string, unknown>): {
  perk?: KeykeeperPerk;
  priceLock?: KeykeeperPriceLock;
} {
  const perk = keykeeperPerkFrom(value.perk);
  const priceLock = keykeeperPriceLockFrom(value.priceLock);
  return {
    ...(perk == null ? {} : { perk }),
    ...(priceLock == null ? {} : { priceLock }),
  };
}
