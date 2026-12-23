// Keykeeper: what a device says when a new recovery code's sheet was shown and
// what follows it didn't go through (DESIGN.md, "The recovery code (D47.1)",
// "Before it's sent": "a sheet that doesn't match what the server keeps can't
// happen without the device saying so"). Three places show a new sheet before
// anything is sent: the end of a recovery, Settings' "Make a new recovery
// code", and a key change. The sheet says "A new sheet replaces this one", so
// someone may have thrown the old one away. When the server refused what
// followed, or it was never sent, the old code is still the one it keeps, and
// the device says so. When no answer came (no connection, the server's own
// trouble), the device can't tell, and says to keep both.

import { ErrorResponse } from "../../models/response/error.response";

/** Where the sheet was shown: a new code alone, or a key change's new sheet. */
export type KeykeeperNewSheetPath = "code" | "key-change";

/**
 * Whether what followed the sheet surely wasn't saved: it was never sent, or
 * the server answered with a refusal (4xx). A 5xx, no answer, or anything else
 * after a send leaves it unknown.
 */
export function keykeeperNewSheetSurelyNotSaved(e: unknown, sent: boolean): boolean {
  if (!sent) {
    return true;
  }
  return (
    e instanceof ErrorResponse &&
    typeof e.statusCode === "number" &&
    e.statusCode >= 400 &&
    e.statusCode < 500
  );
}

/**
 * The sentence about the sheets, to put after the error's own: the new one
 * wasn't saved and the old one still works, or, when that can't be known, to
 * keep both.
 */
export function keykeeperNewSheetSentence(
  e: unknown,
  how: { path: KeykeeperNewSheetPath; sent: boolean },
  t: (key: string) => string,
): string {
  const surely = keykeeperNewSheetSurelyNotSaved(e, how.sent);
  if (how.path === "key-change") {
    return t(surely ? "keykeeperNewSheetNotSaved" : "keykeeperNewSheetMaybeSaved");
  }
  return t(surely ? "keykeeperNewCodeNotSaved" : "keykeeperNewCodeMaybeSaved");
}

/** An error's sentence followed by the sheets' one. */
export function keykeeperWithNewSheetSentence(message: string, sentence: string): string {
  const first = message.trim();
  return first === "" ? sentence : `${first} ${sentence}`;
}

/**
 * A key change stopped after its new recovery code's sheet was shown; the
 * message says what stopped it and what that means for the sheets.
 */
export class KeykeeperNewSheetNotSavedError extends Error {
  constructor(
    message: string,
    /** What stopped it, as it was thrown. */
    readonly reason: unknown,
  ) {
    super(message);
    this.name = "KeykeeperNewSheetNotSavedError";
  }
}

/**
 * The person closed the key change's new recovery code sheet, so the key
 * change stopped before anything was sent.
 */
export class KeykeeperKeyChangeStoppedError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "KeykeeperKeyChangeStoppedError";
  }
}
