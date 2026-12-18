// Keykeeper: "Check sign-in", the background's half (DESIGN.md, "Assisted
// password change", "Check sign-in"). It tells whether a login's saved
// password still signs in to its site:
//
// - Only a request from the extension's own pages starts one, for a login
//   whose password the person may see (view-only members too), where its
//   organization allows assisted password change; at most once an hour per
//   login, and never again after "didn't work" until the item's password
//   changes. One at a time, and never while a password change runs.
// - It opens the item's own site over https in a new tab and works only in
//   that tab, while it's in front. It fills the sign-in form's username and
//   password from the item, presses its button, enters an authenticator code
//   from the item's key where the page asks for one, and hands anything else
//   to the person, with a note naming it.
// - It says "works" only on a positive sign (something to sign out with, no
//   sign-in form), "didn't work" when the form comes back with an error, and
//   "can't tell" otherwise, and records the date and the result for the
//   account, never on the item: nothing on the site or in the item changes.
//
// The content script is the assisted change's (password-change-content.ts).

import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import {
  UriMatchStrategy,
  UriMatchStrategySetting,
} from "@bitwarden/common/models/domain/domain-service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { openAndFillUrl } from "@bitwarden/common/vault/keykeeper/open-and-fill";
import { allowedIn } from "@bitwarden/common/vault/keykeeper/password-change";
import {
  HandOffAnswer,
  HandOffRefusal,
  readSignInCheckHandOff,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import {
  mayCheckSignIn,
  SignInCheckRecord,
  SignInCheckResult,
  signInCheckWait,
} from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { fromExtensionPage } from "../../../keykeeper/extension-sender";
import { BrowserApi } from "../../../platform/browser/browser-api";
import {
  Mismatch,
  PAGE_CODE,
  PAGE_NOTE,
  PAGE_READ,
  PAGE_SIGN_IN,
  PageReading,
  PersonAsk,
  PressAnswer,
  StopSign,
} from "../password-change/password-change-messages";
import { webPageOf } from "../password-change/password-change.background";

import { CheckAnswer, CheckRefusal, CheckStatus } from "./sign-in-check-messages";

/** How long the tab may take to show the sign-in form: time to find the page. */
export const FIND_SIGN_IN_MS = 2 * 60_000;
/** How long after the press the page has to show a result. */
export const CHECK_RESULT_MS = 30_000;
/** How long the person has to finish a hand-over. */
export const CHECK_HANDOVER_MS = 10 * 60_000;
/** A page still drawing its form gets this long after it loads before it's told there's none. */
const DRAWING_MS = 10_000;
/** A page after the press that says nothing either way gets this long before it's "can't tell". */
const SETTLE_MS = 5_000;
const TICK_MS = 1_000;

type CheckNote =
  | "finding"
  | "noForm"
  | "alreadySignedIn"
  | "captcha"
  | "signingIn"
  | "press"
  | "works"
  | "failed"
  | "unsure"
  | "stopped"
  | `blocked.${StopSign | "newCaptcha"}`
  | `ask.${PersonAsk}`
  | "askAuthenticator"
  | "askCode";

/** Each note's message (brand/messages.en.json); each gets the site's host as $SITE$. */
const NOTE_MESSAGES: Record<CheckNote, string> = {
  finding: "keykeeperSignInCheckFinding",
  noForm: "keykeeperSignInCheckNoForm",
  alreadySignedIn: "keykeeperSignInCheckAlreadySignedIn",
  captcha: "keykeeperSignInCheckCaptcha",
  signingIn: "keykeeperSignInCheckSigningIn",
  press: "keykeeperSignInCheckPress",
  works: "keykeeperSignInCheckNoteWorks",
  failed: "keykeeperSignInCheckNoteFailed",
  unsure: "keykeeperSignInCheckNoteUnsure",
  stopped: "keykeeperSignInCheckStopped",
  "blocked.tooMany": "keykeeperPasswordChangeBlockedTooMany",
  "blocked.accountLocked": "keykeeperPasswordChangeBlockedAccountLocked",
  "blocked.suspicious": "keykeeperPasswordChangeBlockedSuspicious",
  "blocked.newCaptcha": "keykeeperPasswordChangeBlockedNewCaptcha",
  "ask.sms": "keykeeperPasswordChangeHandoverSms",
  "ask.emailCode": "keykeeperPasswordChangeHandoverEmailCode",
  "ask.push": "keykeeperPasswordChangeHandoverPush",
  "ask.securityKey": "keykeeperPasswordChangeHandoverSecurityKey",
  "ask.passkey": "keykeeperPasswordChangeHandoverPasskey",
  "ask.emailLink": "keykeeperPasswordChangeHandoverEmail",
  "ask.device": "keykeeperPasswordChangeHandoverDevice",
  askAuthenticator: "keykeeperPasswordChangeHandoverAuthenticator",
  askCode: "keykeeperPasswordChangeHandoverCode",
};

type Run = {
  tabId: number;
  cipherId: string;
  userId: UserId;
  site: string;
  /** The scheme, host, and port of the address the tab opened at. */
  origin: string;
  /** Before the press, it looks for the form; after it, it watches for the result; a hand-over waits for the person. */
  phase: "finding" | "watching" | "handover";
  until: number;
  /** The sign-in was pressed, by the check or by the person after a hand-over. */
  pressed: boolean;
  /** The address of the page it signed in on. */
  signInUrl: string | null;
  /** The pages it entered an authenticator code on: never twice on one. */
  codesEntered: Set<string>;
  loadedAt: number | null;
  nextReadAt: number;
  shownNote: CheckNote | null;
  looking: boolean;
  lookAgain: boolean;
};

export type SignInCheckDependencies = {
  cipherService: Pick<CipherService, "getAllDecrypted">;
  /** A login's last check, for the account. */
  lastCheck: (userId: UserId, cipherId: string) => Promise<SignInCheckRecord | null>;
  /** Records a login's check for the account: the date and the result, never on the item. */
  recordCheck: (userId: UserId, cipherId: string, result: SignInCheckResult) => Promise<void>;
  accountService: AccountService;
  authService: AuthService;
  /** Whether the item asks for the master password (and the account has one to ask for). */
  passwordRepromptRequired: (cipher: CipherView) => Promise<boolean>;
  /** Whether the item is for a page by its websites and the person's match settings, as autofill decides it. */
  itemMatches: (cipher: CipherView, url: string) => Promise<boolean>;
  defaultMatch: () => Promise<UriMatchStrategySetting>;
  /** Whether the page is on the person's list of sites autofill stays out of. */
  isBlocked: (url: string) => Promise<boolean>;
  /** Puts the content script in the tab's top frame. */
  inject: (tabId: number) => Promise<void>;
  /** Sends the tab's top frame a request; undefined when nothing there answers. */
  send: (tabId: number, message: object) => Promise<unknown>;
  t: (key: string, ...substitutions: string[]) => string;
  organizationsAllowing?: (userId: UserId) => Promise<(organizationId: string) => boolean>;
  /** The login's current authenticator code, from its authenticator key; null without one. */
  totpCode?: (cipher: CipherView) => Promise<string | null>;
  /** Whether a password change or a batch is going on: a check waits for it. */
  changeRunning?: () => boolean;
  /** The origin of the account's web vault: a hand-off is taken only from a page there. */
  webVaultOrigin?: (userId: UserId) => Promise<string | null>;
  /** Opens the extension's own page for a login the web vault handed over, in a window of its own. */
  openCheckPage?: (cipherId: string, windowId: number | undefined) => Promise<void>;
  logError: (error: unknown) => void;
  now?: () => number;
};

const originOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
};

const isMismatch = (answer: unknown): answer is Mismatch =>
  (answer as Mismatch | null)?.mismatch === true;

/** Reads a start request, or null when it isn't one. */
export function readCheckRequest(
  message: unknown,
): { cipherId: string; repromptPassed: boolean } | null {
  const m = message as { cipherId?: unknown; repromptPassed?: unknown } | null;
  if (m == null || typeof m.cipherId !== "string" || m.cipherId === "") {
    return null;
  }
  return { cipherId: m.cipherId, repromptPassed: m.repromptPassed === true };
}

export class KeykeeperSignInCheck {
  private run: Run | null = null;
  private last: CheckStatus | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: SignInCheckDependencies) {
    this.now = deps.now ?? (() => Date.now());
  }

  init() {
    BrowserApi.addListener(chrome.tabs.onRemoved, (tabId: number) => {
      if (this.run?.tabId === tabId) {
        void this.stop(this.run, "closed");
      }
    });
    BrowserApi.addListener(
      chrome.tabs.onUpdated,
      (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => {
        const run = this.run;
        if (run?.tabId !== tabId) {
          return;
        }
        if (changeInfo.status === "loading") {
          run.loadedAt = null;
          run.shownNote = null;
        }
        if (changeInfo.status === "complete") {
          run.loadedAt = this.now();
          run.nextReadAt = 0;
          this.trigger();
        }
      },
    );
    BrowserApi.addListener(chrome.tabs.onActivated, ({ tabId }: chrome.tabs.OnActivatedInfo) => {
      if (this.run?.tabId === tabId) {
        this.run.nextReadAt = 0;
        this.trigger();
      }
    });
    // Locking, signing out, or switching accounts stops it.
    this.deps.authService.activeAccountStatus$.subscribe((status) => {
      if (this.run != null && status !== AuthenticationStatus.Unlocked) {
        void this.stop(this.run, "locked");
      }
    });
    this.deps.accountService.activeAccount$.subscribe((account) => {
      if (this.run != null && account?.id !== this.run.userId) {
        void this.stop(this.run, "locked");
      }
    });
  }

  /** Whether a check is running: a password change waits for it. */
  isRunning(): boolean {
    return this.run != null;
  }

  /** How the check of an item is going, or how it last ended in this browser. */
  status(cipherId?: string): CheckStatus | null {
    return cipherId == null || this.last?.cipherId === cipherId ? this.last : null;
  }

  /**
   * An extension page's request to check an item's sign-in. Answers whether
   * it started, and why not. Opens the new tab itself, so only that tab is
   * ever worked in.
   */
  async start(message: unknown, sender: chrome.runtime.MessageSender): Promise<CheckAnswer> {
    const refuse = (reason: CheckRefusal): CheckAnswer => ({ started: false, reason });
    const request = readCheckRequest(message);
    if (request == null || !fromExtensionPage(sender)) {
      return refuse("notAllowed");
    }
    if (this.run != null || this.deps.changeRunning?.() === true) {
      return refuse("running");
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null) {
      return refuse("locked");
    }
    const cipher = await this.cipherFor(userId, request.cipherId);
    if (cipher == null || !mayCheckSignIn(cipher, await this.allows(userId))) {
      return refuse("notAllowed");
    }
    const wait = signInCheckWait(
      await this.deps.lastCheck(userId, cipher.id),
      cipher,
      new Date(this.now()),
    );
    if (wait != null) {
      return refuse(wait);
    }
    if (!request.repromptPassed && (await this.deps.passwordRepromptRequired(cipher))) {
      return refuse("reprompt");
    }
    const url = await this.startPage(cipher);
    if (url == null) {
      return refuse("noWebsite");
    }
    if (this.run != null || this.deps.changeRunning?.() === true) {
      return refuse("running");
    }
    const tab = await BrowserApi.createNewTab(url, true);
    if (tab?.id == null) {
      return refuse("notAllowed");
    }
    this.run = {
      tabId: tab.id,
      cipherId: cipher.id,
      userId,
      site: new URL(url).host.toLowerCase(),
      origin: originOf(url)!,
      phase: "finding",
      until: this.now() + FIND_SIGN_IN_MS,
      pressed: false,
      signInUrl: null,
      codesEntered: new Set(),
      loadedAt: null,
      nextReadAt: 0,
      shownNote: null,
      looking: false,
      lookAgain: false,
    };
    this.setStatus(this.run, "finding", true);
    this.ticker ??= setInterval(() => this.trigger(), TICK_MS);
    return { started: true };
  }

  /**
   * The web vault hands over a login to check, from the top frame of a page
   * at the web vault of the account that's unlocked. It starts nothing: it
   * opens the extension's own page, where the person presses Check sign-in.
   */
  async handOff(message: unknown, sender: chrome.runtime.MessageSender): Promise<HandOffAnswer> {
    const refuse = (reason: HandOffRefusal): HandOffAnswer => ({ handedOver: false, reason });
    const request = readSignInCheckHandOff(message);
    const page = webPageOf(sender);
    if (request == null || page == null) {
      return refuse("notAllowed");
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null) {
      return refuse("locked");
    }
    let vault: string | null = null;
    try {
      vault = (await this.deps.webVaultOrigin?.(userId)) ?? null;
    } catch (error) {
      this.deps.logError(error);
    }
    if (vault == null || originOf(page) !== vault) {
      return refuse("otherAccount");
    }
    if (this.run != null || this.deps.changeRunning?.() === true) {
      return refuse("running");
    }
    const ciphers = await this.deps.cipherService.getAllDecrypted(userId);
    const cipher = ciphers.find((c) => c.id === request.cipherId);
    if (cipher == null) {
      return refuse("otherAccount");
    }
    if (!mayCheckSignIn(cipher, await this.allows(userId))) {
      return refuse("notAllowed");
    }
    try {
      await this.deps.openCheckPage?.(cipher.id, sender.tab?.windowId);
    } catch (error) {
      this.deps.logError(error);
    }
    return { handedOver: true };
  }

  /** The page it opens: the item's first https website that fills, not set to never fill, not blocked. */
  private async startPage(cipher: CipherView): Promise<string | null> {
    const defaultMatch = await this.deps.defaultMatch();
    for (const website of cipher.login.uris ?? []) {
      const url = openAndFillUrl(website);
      if (url == null || !url.startsWith("https://")) {
        continue;
      }
      if ((website.match ?? defaultMatch) === UriMatchStrategy.Never) {
        continue;
      }
      if (!(await this.deps.isBlocked(url))) {
        return url;
      }
    }
    return null;
  }

  /** The item's own site over https, as autofill decides it, and not blocked. */
  private async isSite(run: Run, cipher: CipherView, url: string): Promise<boolean> {
    const origin = originOf(url);
    if (origin == null || !origin.startsWith("https://")) {
      return false;
    }
    if (origin !== run.origin && !(await this.deps.itemMatches(cipher, url))) {
      return false;
    }
    return !(await this.deps.isBlocked(url));
  }

  private trigger() {
    const run = this.run;
    if (run == null) {
      return;
    }
    if (run.looking) {
      run.lookAgain = true;
      return;
    }
    run.looking = true;
    void (async () => {
      try {
        do {
          run.lookAgain = false;
          await this.advance(run);
        } while (run.lookAgain && this.run === run);
      } catch (error) {
        this.deps.logError(error);
      } finally {
        run.looking = false;
      }
    })();
  }

  /** One look at the tab, and the next step if there is one. */
  private async advance(run: Run): Promise<void> {
    if (this.run !== run) {
      return;
    }
    const now = this.now();
    if ((await this.activeUnlockedUser()) !== run.userId) {
      return this.stop(run, "locked");
    }
    const tab = await BrowserApi.getTab(run.tabId)?.catch((): undefined => undefined);
    if (tab?.id == null) {
      return this.stop(run, "closed");
    }
    const cipher = await this.cipherFor(run.userId, run.cipherId);
    if (cipher == null) {
      return this.stop(run, "gone");
    }
    const url = tab.url ?? "";
    if (originOf(url) != null && !(await this.isSite(run, cipher, url))) {
      // Another site: before the press nothing was tried; after it, nobody can tell.
      return run.pressed ? this.finish(run, "unsure") : this.stop(run, "elsewhere");
    }
    if (now > run.until) {
      return run.pressed ? this.finish(run, "unsure") : this.stop(run, "timeout");
    }
    // Only the tab in front, and only a page that finished loading.
    if (
      originOf(url) == null ||
      !tab.active ||
      tab.status !== "complete" ||
      now < run.nextReadAt ||
      this.run !== run
    ) {
      return;
    }
    run.nextReadAt = now + TICK_MS;
    const reading = await this.read(run, url);
    if (reading == null || this.run !== run) {
      return;
    }
    if (run.phase === "finding") {
      return this.beforePress(run, url, cipher, reading);
    }
    return this.afterPress(run, url, cipher, reading);
  }

  /** Before the press: the sign-in form, filled and pressed; or a note saying what's in the way. */
  private async beforePress(run: Run, url: string, cipher: CipherView, r: PageReading) {
    if (r.stopSign != null) {
      return this.block(run, r.stopSign);
    }
    const signInForm = r.form === "signIn" || r.reauth;
    if (!signInForm && r.signOut && !r.codeField) {
      // Already signed in: the saved password can't be checked from here.
      return this.stop(run, "alreadySignedIn");
    }
    if (signInForm) {
      const answer = await this.ask<PressAnswer>(run, {
        command: PAGE_SIGN_IN,
        url,
        username: r.form === "signIn" ? (cipher.login.username ?? "") : null,
        password: cipher.login.password,
        // With a CAPTCHA on the page, the person proves they're not a robot and presses the button.
        submit: !r.captcha,
      });
      if (answer == null || isMismatch(answer) || !answer.filled || this.run !== run) {
        return this.note(run, "noForm");
      }
      run.pressed = true;
      run.signInUrl = url;
      if (answer.submitted) {
        run.phase = "watching";
        run.until = this.now() + CHECK_RESULT_MS;
        return this.note(run, "signingIn");
      }
      run.phase = "handover";
      run.until = this.now() + CHECK_HANDOVER_MS;
      return this.note(run, r.captcha ? "captcha" : "press");
    }
    if (r.captcha) {
      return this.note(run, "captcha");
    }
    const drawing = run.loadedAt == null || this.now() - run.loadedAt < DRAWING_MS;
    return this.note(run, drawing ? "finding" : "noForm");
  }

  /** After the press: the result, an authenticator code, a hand-over, or a sign to stop. */
  private async afterPress(run: Run, url: string, cipher: CipherView, r: PageReading) {
    if (r.stopSign != null) {
      return this.block(run, r.stopSign);
    }
    if (r.captcha && run.phase === "watching") {
      return this.block(run, "newCaptcha");
    }
    const signInForm = r.form === "signIn" || r.reauth;
    if (signInForm && (r.errorMessage || r.invalidField)) {
      return this.finish(run, "failed");
    }
    if (r.codeField) {
      if (r.authenticatorCode && !run.codesEntered.has(url)) {
        run.codesEntered.add(url);
        const code = await this.code(cipher);
        if (code != null) {
          const answer = await this.ask<PressAnswer>(run, { command: PAGE_CODE, url, code });
          if (answer != null && !isMismatch(answer) && answer.submitted) {
            run.phase = "watching";
            run.until = this.now() + CHECK_RESULT_MS;
            return;
          }
        }
      }
      return this.handOver(
        run,
        r.authenticatorCode
          ? "askAuthenticator"
          : r.asks === "sms" || r.asks === "emailCode"
            ? `ask.${r.asks}`
            : "askCode",
      );
    }
    if (r.asks != null && !signInForm) {
      return this.handOver(run, `ask.${r.asks}`);
    }
    if (!signInForm && r.signOut) {
      return this.finish(run, "works");
    }
    const settled = run.loadedAt != null && this.now() - run.loadedAt >= SETTLE_MS;
    if (run.phase === "watching" && !signInForm && settled && url !== run.signInUrl) {
      return this.finish(run, "unsure");
    }
  }

  private async handOver(run: Run, note: CheckNote) {
    if (run.phase !== "handover") {
      run.phase = "handover";
      run.until = this.now() + CHECK_HANDOVER_MS;
    }
    return this.note(run, note);
  }

  /** The site said to stop, or showed a CAPTCHA after the press: it stops at once, as "can't tell". */
  private async block(run: Run, kind: StopSign | "newCaptcha") {
    return this.finish(run, "unsure", `blocked.${kind}`);
  }

  private async code(cipher: CipherView): Promise<string | null> {
    try {
      const code = await this.deps.totpCode?.(cipher);
      return code == null || code === "" ? null : code;
    } catch (error) {
      this.deps.logError(error);
      return null;
    }
  }

  /** Ends the check and records its date and result for the account: nothing else changes. */
  private async finish(run: Run, result: SignInCheckResult, note: CheckNote = result) {
    if (this.run !== run) {
      return;
    }
    this.run = null;
    this.stopTicking();
    try {
      await this.deps.recordCheck(run.userId, run.cipherId, result);
    } catch (error) {
      this.deps.logError(error);
    }
    await this.note(run, note, false, result);
  }

  /** Stops a check before it got a result. Nothing is recorded, unless it pressed already (then "can't tell"). */
  private async stop(
    run: Run,
    reason: "closed" | "elsewhere" | "locked" | "gone" | "timeout" | "alreadySignedIn",
  ) {
    if (this.run !== run) {
      return;
    }
    if (run.pressed && reason === "closed") {
      // The person closed the tab after the press: nobody can tell, and the guard counts it.
      return this.finish(run, "unsure");
    }
    this.run = null;
    this.stopTicking();
    // A note on another site would tell it something: only the item's own site gets one.
    const quiet = reason === "elsewhere" || reason === "closed" || reason === "locked";
    await this.note(run, reason === "alreadySignedIn" ? "alreadySignedIn" : "stopped", false, "stopped", quiet);
  }

  private stopTicking() {
    if (this.ticker != null && this.run == null) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  private setStatus(run: Run, note: CheckNote, running: boolean, result?: CheckStatus["result"]) {
    const text = this.deps.t(NOTE_MESSAGES[note], run.site);
    this.last = { cipherId: run.cipherId, running, text, ...(result != null ? { result } : {}) };
    return text;
  }

  /** Says what's happening on the page, and remembers it for the item's view. */
  private async note(
    run: Run,
    key: CheckNote,
    running = this.run === run,
    result?: CheckStatus["result"],
    quiet = false,
  ) {
    const text = this.setStatus(run, key, running, result);
    if (quiet || run.shownNote === key) {
      return;
    }
    try {
      const tab = await BrowserApi.getTab(run.tabId)?.catch((): undefined => undefined);
      const cipher = await this.cipherFor(run.userId, run.cipherId);
      if (tab?.url == null || cipher == null || !(await this.isSite(run, cipher, tab.url))) {
        return;
      }
      const shown = await this.ask(
        run,
        {
          command: PAGE_NOTE,
          title: this.deps.t("keykeeperSignInCheckNoteTitle"),
          text,
          next: null,
        },
        true,
      );
      if (shown != null && !isMismatch(shown)) {
        run.shownNote = key;
      }
    } catch (error) {
      this.deps.logError(error);
    }
  }

  private async read(run: Run, url: string): Promise<PageReading | null> {
    const answer = await this.ask<PageReading>(
      run,
      { command: PAGE_READ, url, recipe: null, step: 0 },
      true,
    );
    return answer == null || isMismatch(answer) ? null : answer;
  }

  /** Asks the page; a read or a note puts the content script there first if nothing answers. */
  private async ask<T>(run: Run, message: object, inject = false): Promise<T | Mismatch | undefined> {
    let answer = await this.deps.send(run.tabId, message);
    if (answer === undefined && inject) {
      await this.deps.inject(run.tabId);
      answer = await this.deps.send(run.tabId, message);
    }
    return answer as T | Mismatch | undefined;
  }

  private async allows(userId: UserId): Promise<(organizationId: string) => boolean> {
    return this.deps.organizationsAllowing?.(userId) ?? allowedIn([]);
  }

  private async activeUnlockedUser(): Promise<UserId | null> {
    const userId = await firstValueFrom(
      this.deps.accountService.activeAccount$.pipe(getOptionalUserId),
    );
    if (userId == null) {
      return null;
    }
    const status = await this.deps.authService.getAuthStatus(userId);
    return status === AuthenticationStatus.Unlocked ? userId : null;
  }

  /** The login, as it is now: edits and changed permissions count. */
  private async cipherFor(userId: UserId, cipherId: string): Promise<CipherView | null> {
    const cipher = (await this.deps.cipherService.getAllDecrypted(userId)).find(
      (c) => c.id === cipherId,
    );
    if (cipher == null || cipher.type !== CipherType.Login || cipher.isDeleted) {
      return null;
    }
    return cipher;
  }
}
