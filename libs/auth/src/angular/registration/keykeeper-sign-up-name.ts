// Keykeeper: the name typed at the start of signing up, for the master
// password rules at its end (DESIGN.md, "Master password rules (D47.3)": the
// account's name is easy to guess). The end is often another tab, opened
// from the emailed link, so it's kept on this device by the email it's for,
// never in the link, and only for a day.

const KEY = "keykeeperSignUpName";
const DAY_MS = 24 * 60 * 60 * 1000;
/** More sign-ups than this on one device in a day, and the oldest goes. */
const MOST = 20;

type Kept = { email: string; name: string; at: number };

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const normal = (email: string) => email.trim().toLowerCase();

/** What's kept, one entry an email, without any older than a day (or from later). */
function read(kept: Storage, now: number): Kept[] {
  let value: unknown;
  try {
    value = JSON.parse(kept.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (e): e is Kept =>
      e != null &&
      typeof e.email === "string" &&
      typeof e.name === "string" &&
      typeof e.at === "number" &&
      now - e.at <= DAY_MS &&
      now >= e.at,
  );
}

function write(kept: Storage, entries: Kept[]): void {
  if (entries.length === 0) {
    kept.removeItem(KEY);
  } else {
    kept.setItem(KEY, JSON.stringify(entries.slice(-MOST)));
  }
}

/** Keeps the name typed for this email (or forgets this email's, for no name). */
export function rememberSignUpName(email: string, name: string | null, now = Date.now()): void {
  const kept = storage();
  if (kept == null) {
    return;
  }
  try {
    const address = normal(email);
    const others = read(kept, now).filter((e) => e.email !== address);
    if (name == null || name.trim() === "") {
      write(kept, others);
      return;
    }
    write(kept, [...others, { email: address, name: name.trim(), at: now }]);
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
    const entries = read(kept, now);
    // Older ones go as soon as anything looks.
    write(kept, entries);
    return entries.find((e) => e.email === normal(email))?.name ?? null;
  } catch {
    return null;
  }
}
