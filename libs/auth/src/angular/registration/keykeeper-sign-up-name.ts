// Keykeeper: the name typed at the start of signing up, for the master
// password rules at its end (DESIGN.md, "Master password rules (D47.3)": the
// account's name is easy to guess). The end is often another tab, opened
// from the emailed link, so it's kept on this device by the email it's for,
// never in the link, and only for a day.

const KEY = "keykeeperSignUpName";
const DAY_MS = 24 * 60 * 60 * 1000;

type Kept = { email: string; name: string; at: number };

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Keeps the name typed for this email (or forgets one, for no name). */
export function rememberSignUpName(email: string, name: string | null, now = Date.now()): void {
  const kept = storage();
  if (kept == null) {
    return;
  }
  try {
    if (name == null || name.trim() === "") {
      kept.removeItem(KEY);
      return;
    }
    const value: Kept = { email: email.trim().toLowerCase(), name: name.trim(), at: now };
    kept.setItem(KEY, JSON.stringify(value));
  } catch {
    // A browser that keeps nothing: the rules go without the name.
  }
}

/** The name typed for this email in the last day, if any. */
export function signUpNameFor(email: string | null | undefined, now = Date.now()): string | null {
  const kept = storage();
  if (kept == null || email == null) {
    return null;
  }
  try {
    const value = JSON.parse(kept.getItem(KEY) ?? "null") as Kept | null;
    if (
      value == null ||
      typeof value.name !== "string" ||
      value.email !== email.trim().toLowerCase() ||
      typeof value.at !== "number" ||
      now - value.at > DAY_MS ||
      now < value.at
    ) {
      return null;
    }
    return value.name;
  } catch {
    return null;
  }
}
