// Keykeeper: "Check sign-in" (DESIGN.md, "Assisted password change", "Check
// sign-in"): whether a login's saved password still signs in to its site.
// The browser extension does the check; this is the part every app shares:
// who may start one, the lockout guard, and the record of the last check,
// which the item's view shows. The record is the date and the result, and
// nothing secret. It is never written to the item: no edit, no item history,
// no revision. It's kept per account, by item id, in the browser for now,
// and moves into the account's synced "last used" map (DESIGN.md, "Last
// used") as a second value per item, merged across devices by the later date.

import { KEYKEEPER_SIGN_IN_CHECK_DISK, UserKeyDefinition } from "@bitwarden/state";

import { CipherType } from "../enums";

import { passwordChangeWebsite, PasswordChangeItem } from "./password-change";

export type SignInCheckResult = "works" | "failed" | "unsure";

/** A login's last check: when it ended, and what it said. */
export type SignInCheckRecord = { at: string; result: SignInCheckResult };

/** Each login's last check, by item id. */
export type SignInChecks = Record<string, SignInCheckRecord>;

/** How long after a check another one waits: a lockout guard. */
export const SIGN_IN_CHECK_EVERY_MS = 60 * 60_000;

/** At most this many logins' checks are kept: the oldest go first. */
export const MAX_SIGN_IN_CHECKS = 5_000;

const RESULTS: ReadonlySet<string> = new Set(["works", "failed", "unsure"]);
const ID = /^[0-9A-Za-z-]{1,64}$/;

const time = (value: Date | string | null | undefined): number | null => {
  if (value == null) {
    return null;
  }
  const ms = (value instanceof Date ? value : new Date(value)).getTime();
  return Number.isFinite(ms) ? ms : null;
};

/** A record, if it reads cleanly. */
export function readSignInCheck(value: unknown): SignInCheckRecord | null {
  const r = value as Partial<SignInCheckRecord> | null;
  if (
    r == null ||
    typeof r !== "object" ||
    typeof r.result !== "string" ||
    !RESULTS.has(r.result) ||
    typeof r.at !== "string" ||
    time(r.at) == null
  ) {
    return null;
  }
  return { at: r.at, result: r.result as SignInCheckResult };
}

/** The records that read cleanly, by item id; anything else is dropped. */
export function readSignInChecks(value: unknown): SignInChecks {
  const checks: SignInChecks = {};
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return checks;
  }
  for (const [id, record] of Object.entries(value as Record<string, unknown>)) {
    const read = readSignInCheck(record);
    if (ID.test(id) && read != null) {
      checks[id] = read;
    }
  }
  return checks;
}

/**
 * Two devices' records merged, for the synced map: for each item, the later
 * check wins. Kept to the newest MAX_SIGN_IN_CHECKS.
 */
export function mergeSignInChecks(a: SignInChecks, b: SignInChecks): SignInChecks {
  const merged: SignInChecks = { ...readSignInChecks(a) };
  for (const [id, record] of Object.entries(readSignInChecks(b))) {
    const had = merged[id];
    if (had == null || time(record.at)! > time(had.at)!) {
      merged[id] = record;
    }
  }
  const newest = Object.entries(merged)
    .sort(([, x], [, y]) => time(y.at)! - time(x.at)!)
    .slice(0, MAX_SIGN_IN_CHECKS);
  return Object.fromEntries(newest);
}

/** The records with one login's new check. */
export function withSignInCheck(
  checks: SignInChecks | null | undefined,
  cipherId: string,
  result: SignInCheckResult,
  now: Date,
): SignInChecks {
  return mergeSignInChecks(checks ?? {}, { [cipherId]: { at: now.toISOString(), result } });
}

/** Each login's last check in this browser, per account, until the synced "last used" map holds them. */
export const SIGN_IN_CHECKS = new UserKeyDefinition<SignInChecks>(
  KEYKEEPER_SIGN_IN_CHECK_DISK,
  "checks",
  {
    deserializer: (value) => readSignInChecks(value),
    clearOn: ["logout"],
  },
);

/**
 * Whether the person may check the item's sign-in: a login whose password
 * they may see (view-only members too: checking changes nothing), with a
 * password and an https website it can open, not in the trash. An
 * organization's item only where the organization allows assisted password
 * change, since the check presses buttons on its sites in the same way.
 */
export function mayCheckSignIn(
  item: PasswordChangeItem | null | undefined,
  organizationAllows: (organizationId: string) => boolean = () => false,
): boolean {
  if (
    item == null ||
    item.type !== CipherType.Login ||
    item.isDeleted === true ||
    item.viewPassword !== true ||
    typeof item.login?.password !== "string" ||
    item.login.password === "" ||
    passwordChangeWebsite(item.login.uris) == null
  ) {
    return false;
  }
  return item.organizationId == null || organizationAllows(item.organizationId);
}

/** Why a check doesn't start now: checked within the hour, or "didn't work" with the same password since. */
export type SignInCheckWait = "recent" | "failedUnchanged";

type DatedItem = {
  login?: { passwordRevisionDate?: Date | string | null } | null;
  creationDate?: Date | string | null;
};

/**
 * The lockout guard: why another check of the item waits, or null when it
 * may start. After "didn't work", it waits until the item's password changes:
 * its password's revision date (or, for one never changed, the item's
 * creation) after that check.
 */
export function signInCheckWait(
  last: SignInCheckRecord | null | undefined,
  item: DatedItem | null | undefined,
  now: Date,
): SignInCheckWait | null {
  const at = time(last?.at);
  if (last == null || at == null) {
    return null;
  }
  const passwordAt = time(item?.login?.passwordRevisionDate) ?? time(item?.creationDate) ?? 0;
  if (last.result === "failed" && passwordAt <= at) {
    return "failedUnchanged";
  }
  return now.getTime() - at < SIGN_IN_CHECK_EVERY_MS ? "recent" : null;
}

/** The words for a record on the item's view (messages' keys; each takes the date). */
export const SIGN_IN_CHECK_WORDS: Readonly<Record<SignInCheckResult, string>> = {
  works: "keykeeperSignInCheckWorks",
  failed: "keykeeperSignInCheckFailed",
  unsure: "keykeeperSignInCheckUnsure",
};

/** The words for why a check waits. */
export const SIGN_IN_CHECK_WAIT_WORDS: Readonly<Record<SignInCheckWait, string>> = {
  recent: "keykeeperSignInCheckWaitRecent",
  failedUnchanged: "keykeeperSignInCheckWaitFailed",
};
