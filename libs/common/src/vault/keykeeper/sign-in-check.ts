// Keykeeper: "Check sign-in" (DESIGN.md, "Assisted password change", "Check
// sign-in"): whether a login's saved password still signs in to its site.
// The browser extension does the check; this is the part every app shares:
// who may start one, the lockout guard, and the record the check leaves on
// the item, which the item's view shows. The record holds no secret.

import { FieldType } from "../enums";
import { CipherView } from "../models/view/cipher.view";
import { FieldView } from "../models/view/field.view";

import { editableCopy, mayChangePassword, PasswordChangeItem } from "./password-change";

/** The record's field: text, like the password change's marker, and nothing in it is secret. */
export const SIGN_IN_CHECK_FIELD_NAME = "keykeeper.sign-in-check";

export type SignInCheckResult = "works" | "failed" | "unsure";

export type SignInCheckRecord = {
  v: 1;
  result: SignInCheckResult;
  /** When the check ended, as an ISO date. */
  at: string;
  /** The item's password's revision date then: a different one now means the password changed since. */
  passwordAt: string;
};

/** How long after a check another one waits: a lockout guard. */
export const SIGN_IN_CHECK_EVERY_MS = 60 * 60_000;

const RESULTS: ReadonlySet<string> = new Set(["works", "failed", "unsure"]);

type ItemLike = {
  fields?: { name?: string | null; value?: string | null }[] | null;
  login?: { passwordRevisionDate?: Date | string | null } | null;
  creationDate?: Date | string | null;
};

const iso = (value: Date | string | null | undefined): string => {
  if (value == null) {
    return "";
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
};

/** The item's password's revision date, or its creation for a password never changed. */
function passwordDate(item: ItemLike | null | undefined): string {
  return iso(item?.login?.passwordRevisionDate) || iso(item?.creationDate);
}

/** The item's last check, if its record reads cleanly. */
export function lastSignInCheck(item: ItemLike | null | undefined): SignInCheckRecord | null {
  const value = (item?.fields ?? []).find((f) => f.name === SIGN_IN_CHECK_FIELD_NAME)?.value;
  if (typeof value !== "string" || value.length > 500) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  const r = parsed as Partial<SignInCheckRecord> | null;
  if (
    r == null ||
    r.v !== 1 ||
    typeof r.result !== "string" ||
    !RESULTS.has(r.result) ||
    typeof r.at !== "string" ||
    iso(r.at) === "" ||
    typeof r.passwordAt !== "string"
  ) {
    return null;
  }
  return { v: 1, result: r.result as SignInCheckResult, at: r.at, passwordAt: r.passwordAt };
}

/**
 * Whether the person may check the item's sign-in: the same items as an
 * assisted password change (edit and see its password, a password, an https
 * website, not in the trash; an organization's item where it allows assisted
 * password change), since the check records its result on the item.
 */
export function mayCheckSignIn(
  item: PasswordChangeItem | null | undefined,
  organizationAllows: (organizationId: string) => boolean = () => false,
): boolean {
  return mayChangePassword(item, organizationAllows);
}

/** Why a check doesn't start now: checked within the hour, or "didn't work" with the same password since. */
export type SignInCheckWait = "recent" | "failedUnchanged";

/** The lockout guard: why another check of the item waits, or null when it may start. */
export function signInCheckWait(item: ItemLike | null | undefined, now: Date): SignInCheckWait | null {
  const last = lastSignInCheck(item);
  if (last == null) {
    return null;
  }
  if (last.result === "failed" && last.passwordAt === passwordDate(item)) {
    return "failedUnchanged";
  }
  const at = new Date(last.at).getTime();
  return now.getTime() - at < SIGN_IN_CHECK_EVERY_MS ? "recent" : null;
}

/** The item with a check's record, replacing any earlier one. The caller saves it. */
export function withSignInCheck(item: CipherView, result: SignInCheckResult, now: Date): CipherView {
  const copy = editableCopy(item);
  const record: SignInCheckRecord = {
    v: 1,
    result,
    at: now.toISOString(),
    passwordAt: passwordDate(item),
  };
  const field = new FieldView();
  field.name = SIGN_IN_CHECK_FIELD_NAME;
  field.type = FieldType.Text;
  field.value = JSON.stringify(record);
  copy.fields = [...(copy.fields ?? []).filter((f) => f.name !== SIGN_IN_CHECK_FIELD_NAME), field];
  return copy;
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
