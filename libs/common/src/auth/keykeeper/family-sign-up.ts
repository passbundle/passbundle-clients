// Keykeeper: a family's invite link, kept while someone who opened it makes
// an account (DESIGN.md, "A family's invite link", "Signing up with the
// link"). The join page keeps it when they choose Create account, both steps
// of the sign-up form send it, and the server makes the account only with its
// place in that family, on a server that isn't taking new accounts too. Only
// the family's id and the link's token: the join secret stays in the join
// page's address. Kept in this browser's local storage, so the page the
// form's emailed link opens finds it too, for a day at most, and forgotten
// once they're back on the join page signed in.

/** What the sign-up form sends: the family and the link's token. */
export type KeykeeperFamilySignUp = { organizationId: string; token: string };

const KEY = "keykeeperFamilySignUp";
const DAY = 24 * 60 * 60 * 1000;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // No storage here (a service worker, or storage turned off).
    return null;
  }
}

/** Keeps the link for the sign-up form. */
export function keepFamilySignUp(link: KeykeeperFamilySignUp, now = Date.now()): void {
  storage()?.setItem(
    KEY,
    JSON.stringify({ organizationId: link.organizationId, token: link.token, keptAt: now }),
  );
}

/** The link kept for the sign-up form, or null: none, a day old, or not one. */
export function familySignUp(now = Date.now()): KeykeeperFamilySignUp | null {
  const kept = storage()?.getItem(KEY);
  if (kept == null) {
    return null;
  }
  try {
    const { organizationId, token, keptAt } = JSON.parse(kept);
    if (
      typeof organizationId === "string" &&
      typeof token === "string" &&
      typeof keptAt === "number" &&
      now - keptAt >= 0 &&
      now - keptAt < DAY
    ) {
      return { organizationId, token };
    }
  } catch {
    // Not one of ours.
  }
  forgetFamilySignUp();
  return null;
}

/** Forgets the kept link. */
export function forgetFamilySignUp(): void {
  storage()?.removeItem(KEY);
}
