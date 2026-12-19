// Keykeeper: an invite or referral code at sign-up (DESIGN.md, "Perks,
// referral codes and the price lock"). One optional field takes either kind:
// the server checks it while the form is open (`POST
// /api/keykeeper/codes/check`, not signed in), and redeems it once the account
// is saved, when sign-up's last step sends it as `keykeeperCode`. The code is
// kept in this browser between the first step and the last, which the email's
// link may open in another tab, for the address it was given with.
//
// Nothing here decides what a code gives: the server says, and these are its
// answers in words. A code the server refuses is never sent, and the account
// is always made without one.

import { ApiService } from "../../abstractions/api.service";

/** What a code gives, as the server checked it. */
export type KeykeeperCodeCheck =
  | { kind: "perk"; perk: "premium" | "families" | "priceLock"; code: string | null }
  | { kind: "referral"; code: string | null };

/** What happened to the code sent with sign-up's last step, once the account was saved. */
export type KeykeeperCodeOutcome =
  { applied: true; kind: "perk" | "referral" } | { applied: false; message: string | null };

const PERKS = ["premium", "families", "priceLock"] as const;

function codeOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The server's answer to a check, or null for one this code doesn't understand. */
export function codeCheckFrom(answer: unknown): KeykeeperCodeCheck | null {
  if (answer == null || typeof answer !== "object") {
    return null;
  }
  const { kind, perk, code } = answer as { kind?: unknown; perk?: unknown; code?: unknown };
  if (kind === "referral") {
    return { kind: "referral", code: codeOrNull(code) };
  }
  if (kind === "perk" && PERKS.includes(perk as (typeof PERKS)[number])) {
    return { kind: "perk", perk: perk as (typeof PERKS)[number], code: codeOrNull(code) };
  }
  return null;
}

/** Checks a code, counting and writing nothing. Throws the server's refusal (400) as it came. */
export async function checkSignupCode(
  apiService: ApiService,
  code: string,
): Promise<KeykeeperCodeCheck | null> {
  const answer: unknown = await apiService.send(
    "POST",
    "/keykeeper/codes/check",
    { code },
    false,
    true,
  );
  return codeCheckFrom(answer);
}

const PERK_SENTENCES: Record<(typeof PERKS)[number], string> = {
  premium: "keykeeperSignupCodePremium",
  families: "keykeeperSignupCodeFamilies",
  priceLock: "keykeeperSignupCodePriceLock",
};

/** The sentence under the field for a code the server accepted, as a message key. */
export function codeCheckSentenceKey(check: KeykeeperCodeCheck): string {
  return check.kind === "referral" ? "keykeeperSignupCodeReferral" : PERK_SENTENCES[check.perk];
}

/**
 * What the server said about the code in its answer to sign-up's last step,
 * or undefined where it said nothing (no code was sent, or an older server).
 */
export function keykeeperCodeOutcomeFrom(answer: unknown): KeykeeperCodeOutcome | undefined {
  if (answer == null || typeof answer !== "object") {
    return undefined;
  }
  const said = (answer as { keykeeperCode?: unknown }).keykeeperCode;
  if (said == null || typeof said !== "object") {
    return undefined;
  }
  const { applied, kind, message } = said as {
    applied?: unknown;
    kind?: unknown;
    message?: unknown;
  };
  if (applied === true) {
    return { applied: true, kind: kind === "referral" ? "referral" : "perk" };
  }
  if (applied === false) {
    return {
      applied: false,
      message: typeof message === "string" && message.trim() !== "" ? message.trim() : null,
    };
  }
  return undefined;
}

/** Where the code waits between sign-up's first step and its last. */
const KEPT = "keykeeper.signupCode";

function sameAddress(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * This browser's localStorage, which every tab shares, so the code is still
 * there when the email's link opens in a new tab. Null where there's none.
 */
function keptIn(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Keeps the code for sign-up's last step, for this address; null forgets any
 * code kept before, so a code taken out of the field isn't sent.
 */
export function rememberSignupCode(email: string, code: string | null): void {
  const storage = keptIn();
  try {
    if (code == null || code === "") {
      storage?.removeItem(KEPT);
    } else {
      storage?.setItem(KEPT, JSON.stringify({ email: sameAddress(email), code }));
    }
  } catch {
    // Nothing kept: the account is made without the code.
  }
}

/** The code kept for this address at sign-up's first step, or null. */
export function signupCodeFor(email: string | null | undefined): string | null {
  if (email == null || email === "") {
    return null;
  }
  try {
    const kept: unknown = JSON.parse(keptIn()?.getItem(KEPT) ?? "null");
    if (kept == null || typeof kept !== "object") {
      return null;
    }
    const { email: keptFor, code } = kept as { email?: unknown; code?: unknown };
    return keptFor === sameAddress(email) ? codeOrNull(code) : null;
  } catch {
    return null;
  }
}

/** Forgets the kept code, once the account is made. */
export function forgetSignupCode(): void {
  try {
    keptIn()?.removeItem(KEPT);
  } catch {
    // Nothing to forget.
  }
}
