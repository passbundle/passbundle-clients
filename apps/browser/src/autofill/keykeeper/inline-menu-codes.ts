// Keykeeper: one-time codes in the menu inside a field, as each one runs out.
// The menu shows a login's current code, with a countdown that asks for the
// menu's items again when the code changes (every 30 seconds). Upstream then
// draws the whole list again: the button the keyboard was on, or the one
// being clicked, is gone, so a pick made as the code changes fills nothing.
// When only the codes changed, the list keeps its buttons and changes the
// codes it shows in place (overlay/inline-menu/pages/list). And it asks once
// the next code's period has begun: upstream asked up to half a second
// early, got the code that was running out, and drew the list again and
// asked again until the code changed.
//
// Only types are imported, so the menu's own page can use it.

import type { InlineMenuCipherData } from "../background/abstractions/overlay.background";

/**
 * The period a one-time code belongs to at a time: the number of whole
 * periods since 1970, as a code is made (RFC 6238). The menu asks for the
 * next code when it changes, never before.
 */
export function codePeriod(nowMs: number, periodSeconds: number): number {
  return Math.floor(nowMs / 1000 / periodSeconds);
}

/** Six dots, as the menu shows the code of an item that asks for the master password. */
const ASKS_FIRST = "●●●●●●";

/** A code as the menu shows it: "123 456", or six dots for an item that asks for the master password. */
export function shownCode(code: string, asksFirst: boolean): string {
  return asksFirst ? ASKS_FIRST : `${code.substring(0, 3)} ${code.substring(3)}`;
}

/** The items as the menu shows them, but for their codes. */
function withoutCodes(items: InlineMenuCipherData[]): string {
  return JSON.stringify(
    items.map((item) => (item.login ? { ...item, login: { ...item.login, totp: null } } : item)),
  );
}

/**
 * True when the items sent again are the items shown, in the same order,
 * with the same code boxes, and differ at most in their codes.
 */
export function onlyCodesChanged(
  shown: InlineMenuCipherData[],
  sent: InlineMenuCipherData[],
): boolean {
  if (shown.length === 0 || shown.length !== sent.length) {
    return false;
  }
  // A code that came or went changes what the item's row is.
  if (shown.some((item, i) => !item.login?.totp !== !sent[i].login?.totp)) {
    return false;
  }
  return withoutCodes(shown) === withoutCodes(sent);
}
