// Keykeeper: personal sign-up's recovery choice and recovery code preparation
// (DESIGN.md, "Strict: no way back (D54)" and "The recovery code (D47.1)").
// Holds the user key and 12-word recovery code only in memory while the person
// saves and checks their sheet, and drops both once the account is made, Strict
// is picked, or the person leaves.

import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ClientType } from "@bitwarden/common/enums";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserKey } from "@bitwarden/common/types/key";
import { makeRecoveryCode, RandomBytes, RECOVERY_CODE_WORD_COUNT } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncString, LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { PasswordInputResult } from "../../input-password/password-input-result";
import { KeykeeperRegistrationRecoveryCode } from "../registration-finish/registration-finish.service";

/** Copied recovery codes clear from the clipboard after 60 seconds. */
export const RECOVERY_CODE_CLIPBOARD_CLEAR_MS = 60_000;

/** A new recovery code for a user key: what the server keeps, and the key it wraps. */
export type KeykeeperNewRecoveryCode = {
  userKey: UserKey;
  proofHash: string;
  wrap: string;
};

/** A new recovery code's sheet, kept only in memory. */
export type RecoveryCodeSheet = KeykeeperNewRecoveryCode & {
  words: string[];
  code: string;
  serverAddress: string;
  madeAt: Date;
};

/** What step B prepares and shows on the sheet, kept only in memory. */
export type PreparedRecoveryCode = KeykeeperRegistrationRecoveryCode & RecoveryCodeSheet;

/** Text printed on the recovery code sheet. */
export type RecoveryCodeSheetPrint = {
  title: string;
  words: readonly string[];
  accountLabel: string;
  email: string;
  serverLabel: string;
  serverAddress: string;
  dateLabel: string;
  dateText: string;
  body: string;
};

const osRandom: RandomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/**
 * Reads a single typed word the same way `readRecoveryCode` reads words:
 * refuses non-ASCII characters, lowercases A to Z, and splits runs of a to z
 * and hyphens (four EFF words carry a hyphen of their own) on any other ASCII
 * character, so leading/trailing whitespace or the sheet's number doesn't get
 * in the way while two words or stray letters fail.
 */
export function readSingleRecoveryWord(typed: string): string | null {
  for (let i = 0; i < typed.length; i++) {
    if (typed.charCodeAt(i) > 0x7f) {
      return null;
    }
  }
  const words = typed
    .trim()
    .toLowerCase()
    .split(/[^a-z-]+/)
    .filter((word) => word.length > 0);
  return words.length === 1 ? words[0] : null;
}

/**
 * Picks one integer uniformly from `0` to `limit - 1` (`limit <= 256`) by
 * dropping bytes at or above the largest multiple of `limit` below 256.
 */
function uniformIndex(limit: number, random: RandomBytes): number {
  const ceiling = Math.floor(256 / limit) * limit;
  for (;;) {
    const byte = random(1)[0];
    if (byte < ceiling) {
      return byte % limit;
    }
  }
}

/**
 * Two different 1-based positions from 1 to 12, in ascending order. When
 * `previous` is given (after a wrong word), draws a new pair so the person is
 * asked for new positions.
 */
export function pickRecoveryCheckPositions(
  previous: readonly [number, number] | null = null,
  random: RandomBytes = osRandom,
): [number, number] {
  let picked: [number, number] = [1, 2];
  for (let attempt = 0; attempt < 16; attempt++) {
    const firstZero = uniformIndex(RECOVERY_CODE_WORD_COUNT, random);
    const secondOffset = uniformIndex(RECOVERY_CODE_WORD_COUNT - 1, random);
    const secondZero = secondOffset >= firstZero ? secondOffset + 1 : secondOffset;
    picked =
      firstZero < secondZero ? [firstZero + 1, secondZero + 1] : [secondZero + 1, firstZero + 1];
    if (previous == null || picked[0] !== previous[0] || picked[1] !== previous[1]) {
      return picked;
    }
  }
  // A deterministic test source gave the same bytes every time: move to another pair.
  const altFirst = (picked[0] % RECOVERY_CODE_WORD_COUNT) + 1;
  const altSecond =
    (picked[1] % RECOVERY_CODE_WORD_COUNT) + 1 === altFirst
      ? (altFirst % RECOVERY_CODE_WORD_COUNT) + 1
      : (picked[1] % RECOVERY_CODE_WORD_COUNT) + 1;
  return altFirst < altSecond ? [altFirst, altSecond] : [altSecond, altFirst];
}

/** Formats the sheet's creation date in US English. */
export function formatRecoverySheetDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** A standalone HTML page holding only the recovery code sheet, for Print and Save as PDF. */
export function printableRecoverySheet(sheet: RecoveryCodeSheetPrint): string {
  const left = sheet.words
    .slice(0, 6)
    .map((word, index) => `<li><span class="num">${index + 1}.</span> ${escapeHtml(word)}</li>`)
    .join("");
  const right = sheet.words
    .slice(6, 12)
    .map((word, index) => `<li><span class="num">${index + 7}.</span> ${escapeHtml(word)}</li>`)
    .join("");
  const allMetaRows: [string, string][] = [
    [sheet.accountLabel, sheet.email],
    [sheet.serverLabel, sheet.serverAddress],
    [sheet.dateLabel, sheet.dateText],
  ];
  const metaRows = allMetaRows.filter(([, value]) => value !== "");
  const meta = metaRows
    .map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`)
    .join("");

  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    `<title>${escapeHtml(sheet.title)}</title>`,
    "<style>",
    "*{box-sizing:border-box}",
    "body{font:15px/1.5 system-ui,-apple-system,sans-serif;margin:2.5rem;color:#000;background:#fff;max-width:42rem}",
    "h1{font-size:24px;margin:0 0 1.25rem}",
    ".words{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem;padding:1.25rem;border:1.5px solid #000;border-radius:10px;margin:0 0 1.25rem}",
    "ol{list-style:none;margin:0;padding:0}",
    "li{font:600 18px/1.8 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}",
    ".num{display:inline-block;width:2.2rem;font-weight:400;color:#444}",
    "dl{display:grid;grid-template-columns:auto 1fr;gap:.35rem 1rem;margin:0 0 1.25rem;font-size:14px}",
    "dt{font-weight:600}dd{margin:0;word-break:break-all}",
    "p{margin:0;font-size:14px;line-height:1.55}",
    "</style></head><body>",
    `<h1>${escapeHtml(sheet.title)}</h1>`,
    `<div class="words"><ol>${left}</ol><ol start="7">${right}</ol></div>`,
    `<dl>${meta}</dl>`,
    `<p>${escapeHtml(sheet.body)}</p>`,
    "</body></html>",
  ].join("");
}

@Injectable({ providedIn: "root" })
export class KeykeeperRecoveryStepsService {
  private readonly apiService = inject(ApiService, { optional: true });
  private readonly environmentService = inject(EnvironmentService, { optional: true });
  private readonly legacyCompatKeyService = inject(LegacyCompatKeyService, { optional: true });
  private readonly platformUtilsService = inject(PlatformUtilsService, { optional: true });

  private held: PreparedRecoveryCode | null = null;
  private clearClipboardTimer: ReturnType<typeof setTimeout> | null = null;
  /** The web vault's window a code was copied in, until it's cleared. */
  private copiedIn: Window | null = null;

  /**
   * Asks `GET /api/config` unauthenticated whether the server sends email.
   * Any missing field or failed request is treated as sending email.
   */
  async fetchSendsEmail(): Promise<boolean> {
    if (this.apiService == null) {
      return true;
    }
    try {
      const response = (await this.apiService.send("GET", "/config", null, false, true)) as {
        keykeeper?: { sendsEmail?: unknown };
        Keykeeper?: { SendsEmail?: unknown };
      } | null;
      const flag = response?.keykeeper?.sendsEmail ?? response?.Keykeeper?.SendsEmail;
      return flag !== false;
    } catch {
      return true;
    }
  }

  /** The web vault's own address, for the recovery code sheet. */
  async getServerAddress(): Promise<string> {
    const stream =
      this.environmentService?.environment$ ?? this.environmentService?.globalEnvironment$;
    if (stream == null) {
      return "";
    }
    try {
      const environment = await firstValueFrom(stream);
      return environment?.getWebVaultUrl() ?? "";
    } catch {
      return "";
    }
  }

  /** Currently prepared recovery code and user key, if one is held in memory. */
  getPreparedCode(): PreparedRecoveryCode | null {
    return this.held;
  }

  /**
   * Makes the account's user key and its encrypted form under the master key
   * (with the same master key `DefaultRegistrationFinishService` would make),
   * then wraps the user key in a new 12-word recovery code
   * (`prepareRecoveryCodeFor`).
   */
  async prepareRecoveryCode(
    passwordInputResult: PasswordInputResult,
    random?: RandomBytes,
  ): Promise<PreparedRecoveryCode> {
    this.discardPreparedCode();
    if (this.legacyCompatKeyService == null) {
      throw new Error("Key service is unavailable.");
    }
    if (
      !passwordInputResult?.newPassword ||
      !passwordInputResult.salt ||
      passwordInputResult.kdfConfig == null
    ) {
      throw new Error("Master password details are incomplete.");
    }

    const masterKey = await this.legacyCompatKeyService.makeMasterKey(
      passwordInputResult.newPassword,
      passwordInputResult.salt,
      passwordInputResult.kdfConfig,
    );
    const [userKey, encryptedUserKey]: [UserKey, EncString] =
      await this.legacyCompatKeyService.makeUserKey(masterKey);
    if (!userKey || !encryptedUserKey) {
      throw new Error("User key could not be created.");
    }

    const prepared: PreparedRecoveryCode = {
      ...(await this.prepareRecoveryCodeFor(userKey, random)),
      encryptedUserKey,
    };
    this.held = prepared;
    return prepared;
  }

  /**
   * A new 12-word recovery code's sheet for a user key that's already made:
   * sign-up's, or the one a recovery opened (DESIGN.md, "The recovery code
   * (D47.1)", "Using it", step 8), which keeps its user key. `makeRecoveryCode`
   * verifies its own wrap before returning. Not held here: the caller keeps it.
   */
  async prepareRecoveryCodeFor(userKey: UserKey, random?: RandomBytes): Promise<RecoveryCodeSheet> {
    const made = await makeRecoveryCode(userKey.toEncoded(), random);
    return {
      userKey,
      words: made.words,
      code: made.code,
      proofHash: made.proofHash,
      wrap: made.wrap,
      serverAddress: await this.getServerAddress(),
      madeAt: new Date(),
    };
  }

  /** Drops any prepared user key and recovery code from memory. */
  discardPreparedCode(): void {
    this.held = null;
  }

  /** Checks the two typed words against the recovery code's words at `positions`. */
  verifyWords(
    words: readonly string[],
    positions: readonly [number, number],
    firstTyped: string,
    secondTyped: string,
  ): boolean {
    const first = readSingleRecoveryWord(firstTyped);
    const second = readSingleRecoveryWord(secondTyped);
    if (first == null || second == null) {
      return false;
    }
    return first === words[positions[0] - 1] && second === words[positions[1] - 1];
  }

  /**
   * Whether a copied code waits for the person's next action to be cleared:
   * the web vault, where a browser lets a page write the clipboard only right
   * after the person does something, so a timer's clear never happens. It
   * can't be sure of it either (the tab may close first), so the page says to
   * clear the clipboard.
   */
  copyClearsOnNextAction(): boolean {
    return this.platformUtilsService?.getClientType() === ClientType.Web;
  }

  /**
   * Copies the 12 words to the clipboard. In the web vault, the person's next
   * action in the flow clears them (`clearCopiedCode`). Elsewhere they clear
   * after 60 seconds, both via `PlatformUtilsService.copyToClipboard`'s
   * `clearMs` option (used by the extension's background service) and via a
   * 60-second timer while the page is open.
   */
  copyRecoveryCode(code: string, win: Window = window): void {
    if (this.platformUtilsService == null || !code) {
      return;
    }
    if (this.clearClipboardTimer != null) {
      clearTimeout(this.clearClipboardTimer);
      this.clearClipboardTimer = null;
    }
    if (this.copyClearsOnNextAction()) {
      this.platformUtilsService.copyToClipboard(code, { window: win });
      this.copiedIn = win;
      return;
    }
    this.platformUtilsService.copyToClipboard(code, {
      clearMs: RECOVERY_CODE_CLIPBOARD_CLEAR_MS,
      window: win,
    });
    this.clearClipboardTimer = setTimeout(() => {
      this.clearClipboardTimer = null;
      void this.clearClipboardIfUnchanged(code, win);
    }, RECOVERY_CODE_CLIPBOARD_CLEAR_MS);
  }

  /**
   * In the web vault, clears a code copied there, from the person's next
   * action in the flow (ticking "I saved my recovery code", Continue, the
   * check's submit, Back, closing the dialog), while the browser still counts
   * it as theirs: upstream's `"\u0000"` (an empty copy copies nothing), then
   * `navigator.clipboard.writeText("")` while the page has focus. Nothing
   * when nothing was copied here since the last clear.
   */
  clearCopiedCode(): void {
    const win = this.copiedIn;
    if (win == null || this.platformUtilsService == null) {
      return;
    }
    this.copiedIn = null;
    this.platformUtilsService.copyToClipboard("\u0000", { clearing: true, window: win });
    try {
      const clipboard = win.navigator?.clipboard;
      if (win.document?.hasFocus?.() === true && typeof clipboard?.writeText === "function") {
        void clipboard.writeText("").catch(() => {
          // The browser refused: the "\u0000" copy is what's left.
        });
      }
    } catch {
      // As above.
    }
  }

  private async clearClipboardIfUnchanged(copiedCode: string, win: Window): Promise<void> {
    if (this.platformUtilsService == null) {
      return;
    }
    let shouldClear = true;
    try {
      const current = await this.platformUtilsService.readFromClipboard();
      if (typeof current === "string") {
        shouldClear = current === copiedCode;
      }
    } catch {
      // A client that can't read the clipboard: clear it unconditionally.
      shouldClear = true;
    }
    if (shouldClear) {
      this.platformUtilsService.copyToClipboard("", { clearing: true, window: win });
    }
  }

  /** Opens a page holding only the recovery code sheet and opens the browser's print dialog. */
  printRecoverySheet(sheet: RecoveryCodeSheetPrint, win: Window = window): void {
    const page = win.open("", "_blank");
    if (page == null) {
      return;
    }
    page.document.open();
    page.document.write(printableRecoverySheet(sheet));
    page.document.close();
    page.focus();
    page.print();
  }
}
