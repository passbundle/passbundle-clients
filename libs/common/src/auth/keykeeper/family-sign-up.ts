// Keykeeper: a family's invite link, kept while someone who opened it makes
// an account (DESIGN.md, "A family's invite link", "Signing up with the
// link"). The join page keeps it when they choose Create account and opens
// the sign-up form saying so (`FAMILY_SIGN_UP_PARAM`); only that form sends
// it, and binds it to the address it signed up; the last step sends it only
// for that address, and once: it's forgotten then, as it is after a refusal,
// after a day, and back on the join page signed in. Only the family's id and
// the link's token: the join secret stays in the join page's address. Kept
// in this browser's local storage, so the page the form's emailed link opens
// finds it too.

/** What the sign-up form sends: the family and the link's token. */
export type KeykeeperFamilySignUp = { organizationId: string; token: string };

/** The sign-up form's query parameter that says the join page opened it. */
export const FAMILY_SIGN_UP_PARAM = "keykeeperFamilySignUp";

const KEY = "keykeeperFamilySignUp";
const DAY = 24 * 60 * 60 * 1000;

type Kept = KeykeeperFamilySignUp & { keptAt: number; email?: string };

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // No storage here (a service worker, or storage turned off).
    return null;
  }
}

function read(now: number): Kept | null {
  const kept = storage()?.getItem(KEY);
  if (kept == null) {
    return null;
  }
  try {
    const { organizationId, token, keptAt, email } = JSON.parse(kept);
    if (
      typeof organizationId === "string" &&
      typeof token === "string" &&
      typeof keptAt === "number" &&
      (email === undefined || typeof email === "string") &&
      now - keptAt >= 0 &&
      now - keptAt < DAY
    ) {
      return { organizationId, token, keptAt, email };
    }
  } catch {
    // Not one of ours.
  }
  forgetFamilySignUp();
  return null;
}

/** Keeps the link for the sign-up form the join page opens. */
export function keepFamilySignUp(link: KeykeeperFamilySignUp, now = Date.now()): void {
  storage()?.setItem(
    KEY,
    JSON.stringify({ organizationId: link.organizationId, token: link.token, keptAt: now }),
  );
}

/** The link kept for the sign-up form, or null: none, a day old, or not one. */
export function familySignUp(now = Date.now()): KeykeeperFamilySignUp | null {
  const kept = read(now);
  return kept == null ? null : { organizationId: kept.organizationId, token: kept.token };
}

/** Binds the kept link to the address the form's first step sent it with. */
export function bindFamilySignUp(email: string, now = Date.now()): void {
  const kept = read(now);
  if (kept != null) {
    storage()?.setItem(KEY, JSON.stringify({ ...kept, email: email.trim().toLowerCase() }));
  }
}

/**
 * The last step's look: the link, if it was bound to this address, and
 * forgotten either way, so it's sent once at most.
 */
export function takeFamilySignUp(email: string, now = Date.now()): KeykeeperFamilySignUp | null {
  const kept = read(now);
  forgetFamilySignUp();
  if (kept == null || kept.email == null || kept.email !== email.trim().toLowerCase()) {
    return null;
  }
  return { organizationId: kept.organizationId, token: kept.token };
}

/** Forgets the kept link. */
export function forgetFamilySignUp(): void {
  storage()?.removeItem(KEY);
}
