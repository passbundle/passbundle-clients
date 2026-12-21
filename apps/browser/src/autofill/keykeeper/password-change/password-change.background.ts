// Keykeeper: assisted password change, the background's half (DESIGN.md,
// "Assisted password change"). Change password on a login, in one of the
// extension's own pages, asks this to change the password on the site:
//
// - Only a request from the extension's own pages starts one, for a login the
//   person can edit and see the password of, and one runs at a time.
// - It opens a new tab at the site's change-password page and works only in
//   that tab, only while it's in front, and only while it shows the item's
//   own site over https. A top-level page anywhere else stops it for good.
// - It saves the new password to the item (the old one goes to password
//   history, and the server keeps the version before) before anything is
//   filled or pressed, with a marker that says the change isn't finished.
// - It fills the site's form and presses its button, or hands the filled
//   form to the person for a CAPTCHA, a code, or a button it can't be sure
//   of, and stops with a plain note for anything it doesn't recognize.
// - It tells changed, refused, and can't tell apart, and leaves the item's
//   marker saying which, so the item asks "Did the new password work?" and
//   puts the old password back with one click.
//
// Every step reads the tab again first. The content script
// (password-change-content.ts) only answers this, at the address it checked.
//
// The web vault can hand it a login with the list it's on (the offboarding
// list, Health's reports): that starts nothing. It keeps the list and opens
// the extension's own list page, where the person starts each change with a
// click, and after each one the note on the site's page points to the toolbar
// button for the next (DESIGN.md, "From the web vault, a list at a time").

import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import {
  UriMatchStrategy,
  UriMatchStrategySetting,
} from "@bitwarden/common/models/domain/domain-service";
import {
  KEYKEEPER_PASSWORD_CHANGE_MEMORY,
  UserKeyDefinition,
} from "@bitwarden/common/platform/state";
import { changePasswordUrlFor } from "@bitwarden/common/tools/keykeeper/change-password-urls";
import {
  PasswordChangeRecipe,
  recipeForHost,
  recipeRules,
} from "@bitwarden/common/tools/keykeeper/password-change-recipes";
import {
  passwordForChange,
  rulesForFields,
} from "@bitwarden/common/tools/keykeeper/password-rules";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { openAndFillUrl } from "@bitwarden/common/vault/keykeeper/open-and-fill";
import {
  mayChangePassword,
  allowedIn,
  PasswordChangeState,
  withChangeConfirmed,
  withChangeState,
  withNewPassword,
} from "@bitwarden/common/vault/keykeeper/password-change";
import {
  HandOffAnswer,
  HandOffList,
  HandOffRefusal,
  readHandOffRequest,
  readResultsRequest,
  WalkResult,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { fromExtensionPage } from "../../../keykeeper/extension-sender";
import { BrowserApi } from "../../../platform/browser/browser-api";

import {
  FillAnswer,
  Mismatch,
  PAGE_FILL,
  PAGE_NOTE,
  PAGE_READ,
  PAGE_STEP,
  PAGE_WATCH,
  PageReading,
  StartAnswer,
  WalkState,
} from "./password-change-messages";

export { PASSWORD_CHANGE_START, PASSWORD_CHANGE_STATUS } from "./password-change-messages";

/** How long the tab may take to show a change-password form: time to sign in, or to find the page. */
export const FIND_FORM_MS = 5 * 60_000;
/** How long after the press the page has to show a result. */
export const RESULT_MS = 30_000;
/** How long the person has to finish on the page after a hand-over. */
export const HANDOVER_MS = 10 * 60_000;
/** A page still drawing its form gets this long after it loads before it's told there's none. */
const DRAWING_MS = 10_000;
/** A page the site loaded after the press, with nothing on it either way, gets this long to say something. */
const NEXT_PAGE_MS = 3_000;
/** The longest one look at the page takes, so the background keeps checking the tab in between. */
const WATCH_CHUNK_MS = 20_000;
/** Upstream's event type for "Changed an item's password on its website", PassBundle's own (1192). */
export const PASSWORD_CHANGED_EVENT = 1192;
/** How often a running change looks at its tab. */
const TICK_MS = 1_000;
/** How often a page without the form is read again, besides on a load or a return to the front. */
const READ_AGAIN_MS = 2_000;

/** Why a change stopped before its new password was saved. Nothing was changed. */
type StopReason =
  | "closed"
  | "elsewhere"
  | "locked"
  | "gone"
  | "timeout"
  | "noCurrent"
  | "ambiguous"
  | "rules"
  | "changedMeanwhile"
  | "saveFailed";

/** What the note on the page says, by its message's key. */
type NoteKey =
  | "finding"
  | "signIn"
  | "noForm"
  | "captchaFirst"
  | "saving"
  | "submitting"
  | "handoverCaptcha"
  | "handoverCode"
  | "handoverEmail"
  | "handoverForm"
  | "handoverButton"
  | "changed"
  | "refused"
  | "unsure"
  | `stopped.${StopReason}`
  | "elsewhereAfterSave"
  | "lockedAfterSave";

/** Each note's message (brand/messages.en.json). Each gets the site's host as $SITE$. */
const NOTE_MESSAGES: Record<NoteKey, string> = {
  finding: "keykeeperPasswordChangeFinding",
  signIn: "keykeeperPasswordChangeSignIn",
  noForm: "keykeeperPasswordChangeNoForm",
  captchaFirst: "keykeeperPasswordChangeCaptchaFirst",
  saving: "keykeeperPasswordChangeSaving",
  submitting: "keykeeperPasswordChangeSubmitting",
  handoverCaptcha: "keykeeperPasswordChangeHandoverCaptcha",
  handoverCode: "keykeeperPasswordChangeHandoverCode",
  handoverEmail: "keykeeperPasswordChangeHandoverEmail",
  handoverForm: "keykeeperPasswordChangeHandoverForm",
  handoverButton: "keykeeperPasswordChangeHandoverButton",
  changed: "keykeeperPasswordChangeChanged",
  refused: "keykeeperPasswordChangeRefused",
  unsure: "keykeeperPasswordChangeUnsure",
  "stopped.closed": "keykeeperPasswordChangeStoppedClosed",
  "stopped.elsewhere": "keykeeperPasswordChangeStoppedElsewhere",
  "stopped.locked": "keykeeperPasswordChangeStoppedLocked",
  "stopped.gone": "keykeeperPasswordChangeStoppedGone",
  "stopped.timeout": "keykeeperPasswordChangeStoppedTimeout",
  "stopped.noCurrent": "keykeeperPasswordChangeStoppedNoCurrent",
  "stopped.ambiguous": "keykeeperPasswordChangeStoppedAmbiguous",
  "stopped.rules": "keykeeperPasswordChangeStoppedRules",
  "stopped.changedMeanwhile": "keykeeperPasswordChangeStoppedChangedMeanwhile",
  "stopped.saveFailed": "keykeeperPasswordChangeStoppedSaveFailed",
  elsewhereAfterSave: "keykeeperPasswordChangeElsewhereAfterSave",
  lockedAfterSave: "keykeeperPasswordChangeLockedAfterSave",
};

type Phase = "finding" | "busy" | "fill" | "watching" | "handover";

type Run = {
  tabId: number;
  cipherId: string;
  userId: UserId;
  /** The site's host, for the marker and the notes. */
  site: string;
  /** The scheme, host, and port of the address the tab opened at. */
  origin: string;
  /** The password the item had at the start: a different one by the save means someone changed it meanwhile. */
  oldPassword: string;
  recipe: PasswordChangeRecipe | null;
  step: number;
  phase: Phase;
  findUntil: number;
  watchUntil: number;
  /** When the tab's page last finished loading. */
  loadedAt: number | null;
  /** The new password is saved to the item: a stop now leaves "Did it work?". */
  saved: boolean;
  /** The fill waiting for the tab to come back to the front. */
  pendingFill: { url: string; next: string; submit: boolean; handover: NoteKey } | null;
  /** A page came after the one that was filled. */
  navigatedSinceFill: boolean;
  /** The note the page in the tab shows now, so it isn't sent again. */
  shownNote: NoteKey | null;
  /** The new password is being saved: a stop now waits for the save to end. */
  saving: boolean;
  /** Started from the list page, for the login the list offered: its notes point to the next one. */
  walk: boolean;
  /** A page without the form is read again on a load, a return to the front, or after this. */
  nextReadAt: number;
  stopRequested: StopReason | null;
};

/** The last thing a change said, for the item's card and for tests. */
export type PasswordChangeStatus = {
  cipherId: string;
  tabId: number;
  running: boolean;
  note: NoteKey;
  text: string;
  /** How it ended, once it has. */
  result?: PasswordChangeState | "changed" | "stopped";
  /** The note's line about a list's next login, when there is one. */
  next?: string;
};

/** A list the web vault handed over, for the account that was unlocked then. */
type Walk = {
  userId: UserId;
  list: HandOffList;
  /** The list's logins, in the web vault's order: the account's own, and only those the person may change. */
  ids: string[];
  /** The login the person picked in the web vault, offered first whatever happened to it before. */
  picked: string | null;
  /** Where the list goes on from: after the last login started or skipped. */
  from: number;
};

/** The list and its results, as they're kept across the background's restarts: ids and states only. */
export type KeptLists = {
  walk: Walk | null;
  results: Record<string, WalkResult>;
};

/**
 * The browser stops an idle background after half a minute and starts it
 * again when it's needed, so the list is kept in the browser's memory, never
 * on disk, and cleared when the account locks or signs out.
 */
export const PASSWORD_CHANGE_LISTS = new UserKeyDefinition<KeptLists>(
  KEYKEEPER_PASSWORD_CHANGE_MEMORY,
  "lists",
  {
    deserializer: (kept) => kept,
    clearOn: ["lock", "logout"],
  },
);

export type PasswordChangeDependencies = {
  cipherService: Pick<CipherService, "getAllDecrypted" | "updateWithServer">;
  accountService: AccountService;
  authService: AuthService;
  /** Whether the item asks for the master password (and the account has one to ask for). */
  passwordRepromptRequired: (cipher: CipherView) => Promise<boolean>;
  /** Whether the item is for a page by its websites and the person's match settings, as autofill decides it. */
  itemMatches: (cipher: CipherView, url: string) => Promise<boolean>;
  /** The person's default match setting, for a website without one of its own. */
  defaultMatch: () => Promise<UriMatchStrategySetting>;
  /** Whether the page is on the person's list of sites autofill stays out of. */
  isBlocked: (url: string) => Promise<boolean>;
  /** A new password from the generator: the person's settings and the organization's policy. */
  generatePassword: () => Promise<string>;
  /** Puts the content script in the tab's top frame. */
  inject: (tabId: number) => Promise<void>;
  /** Sends the tab's top frame a request; undefined when nothing there answers. */
  send: (tabId: number, message: object) => Promise<unknown>;
  /** The extension's words. */
  t: (key: string, ...substitutions: string[]) => string;
  /**
   * Which of the person's organizations allow it on their items, as their
   * sync says (`allowedIn`). Without it, none do.
   */
  organizationsAllowing?: (userId: UserId) => Promise<(organizationId: string) => boolean>;
  /**
   * Tells an organization's event log that a change saved a new password to
   * one of its items (upstream's client events, sent at once). Personal items
   * get none.
   */
  collectEvent?: (type: number, cipherId: string, organizationId: string) => Promise<void>;
  recipeFor?: (host: string) => PasswordChangeRecipe | null;
  changePageFor?: (host: string) => string | null;
  /**
   * The origin of the account's web vault, as the extension's settings have
   * it: a hand-off is taken only from a page there. Without it, none is.
   */
  webVaultOrigin?: (userId: UserId) => Promise<string | null>;
  /** Where the list and its results are kept across the background's restarts (`PASSWORD_CHANGE_LISTS`). */
  lists?: {
    load: (userId: UserId) => Promise<KeptLists | null>;
    save: (userId: UserId, lists: KeptLists | null) => Promise<void>;
  };
  /** Opens the extension's list page in a window of its own, beside the given window. */
  openWalkPage?: (windowId: number | undefined) => Promise<void>;
  /** Points the toolbar button at the list page, or back at the items. */
  showWalkInToolbar?: (show: boolean) => Promise<void>;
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

const hostOf = (url: string): string => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
};

const isMismatch = (answer: unknown): answer is Mismatch =>
  (answer as Mismatch | null)?.mismatch === true;

/** Reads a start request, or null when it isn't one. */
export function readStartRequest(
  message: unknown,
): { cipherId: string; repromptPassed: boolean; walk: boolean } | null {
  const m = message as { cipherId?: unknown; repromptPassed?: unknown; walk?: unknown } | null;
  if (m == null || typeof m.cipherId !== "string" || m.cipherId === "") {
    return null;
  }
  return { cipherId: m.cipherId, repromptPassed: m.repromptPassed === true, walk: m.walk === true };
}

/** The address of a web page that sent a message: its tab's top frame, never an extension page. */
function webPageOf(sender: chrome.runtime.MessageSender | undefined): string | null {
  if (
    sender == null ||
    sender.id !== chrome.runtime.id ||
    sender.tab?.id == null ||
    sender.frameId !== 0 ||
    typeof sender.url !== "string" ||
    sender.url.startsWith(chrome.runtime.getURL(""))
  ) {
    return null;
  }
  return sender.url;
}

/** How a change's last word reads on a list. */
function walkResultOf(note: NoteKey, result: PasswordChangeStatus["result"]): WalkResult {
  switch (result) {
    case "changed":
    case "refused":
    case "stopped":
      return result;
    case "unsure":
    case "pending":
      return "unsure";
  }
  return note.startsWith("handover") ? "handover" : "running";
}

export class KeykeeperPasswordChange {
  private run: Run | null = null;
  private last: PasswordChangeStatus | null = null;
  private busy = false;
  private again = false;
  private ticker: ReturnType<typeof setInterval> | null = null;
  /** The list the web vault handed over last, if the person hasn't said they're done with it. */
  private walk: Walk | null = null;
  /** How each login's change went in this browser, by id, for the account in `listsUser`. */
  private readonly results = new Map<string, WalkResult>();
  /** The account the list and the results are for. Locking or switching accounts forgets both. */
  private listsUser: UserId | null = null;
  /** The list kept from before the background restarted has been read. */
  private ready: Promise<void> = Promise.resolve();
  /** The lists' saves, one after another, so the last one is what's kept. */
  private keeping: Promise<void> = Promise.resolve();
  /**
   * Goes up at each lock, sign-out, and switch of accounts. Work that waited
   * on something meanwhile checks it before it keeps or opens anything.
   */
  private epoch = 0;
  /** The active account as last seen, to tell a switch from the first look. */
  private seenAccount: UserId | null | undefined;
  private readonly now: () => number;
  private readonly organizationsAllowing: (
    userId: UserId,
  ) => Promise<(organizationId: string) => boolean>;
  private readonly recipeFor: (host: string) => PasswordChangeRecipe | null;
  private readonly changePageFor: (host: string) => string | null;
  private readonly webVaultOrigin: (userId: UserId) => Promise<string | null>;
  private readonly openWalkPage: (windowId: number | undefined) => Promise<void>;
  private readonly showWalkInToolbar: (show: boolean) => Promise<void>;

  constructor(private readonly deps: PasswordChangeDependencies) {
    this.now = deps.now ?? (() => Date.now());
    this.organizationsAllowing = deps.organizationsAllowing ?? (async () => allowedIn([]));
    this.recipeFor = deps.recipeFor ?? ((host) => recipeForHost(host));
    this.changePageFor = deps.changePageFor ?? ((host) => changePasswordUrlFor(host));
    this.webVaultOrigin = deps.webVaultOrigin ?? (async () => null);
    this.openWalkPage = deps.openWalkPage ?? (async () => {});
    this.showWalkInToolbar = deps.showWalkInToolbar ?? (async () => {});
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
    if (chrome.webNavigation?.onCommitted != null) {
      BrowserApi.addListener(
        chrome.webNavigation.onCommitted,
        (details: chrome.webNavigation.WebNavigationTransitionCallbackDetails) => {
          if (details.frameId === 0 && this.run?.tabId === details.tabId) {
            void this.onCommitted(this.run, details.url);
          }
        },
      );
    }
    // Locking, signing out, or switching accounts stops it, and forgets the list and its results.
    this.deps.authService.activeAccountStatus$.subscribe((status) => {
      if (this.run != null && status !== AuthenticationStatus.Unlocked) {
        void this.stop(this.run, "locked");
      }
      if (status !== AuthenticationStatus.Unlocked) {
        this.forgetLists();
      }
    });
    this.deps.accountService.activeAccount$.subscribe((account) => {
      if (this.run != null && account?.id !== this.run.userId) {
        void this.stop(this.run, "locked");
      }
      const switched = this.seenAccount !== undefined && this.seenAccount !== (account?.id ?? null);
      this.seenAccount = account?.id ?? null;
      if (switched) {
        this.forgetLists();
      }
    });
    this.ready = this.restoreLists();
  }

  /**
   * A background that just started goes on with the list it kept, if the same
   * account is still unlocked, and points the toolbar button accordingly.
   */
  private async restoreLists() {
    const epoch = this.epoch;
    try {
      const userId = await this.activeUnlockedUser();
      const kept = userId == null ? null : await this.deps.lists?.load(userId);
      if (kept != null && epoch === this.epoch) {
        this.listsUser = userId;
        this.walk = kept.walk == null ? null : { ...kept.walk };
        for (const [id, result] of Object.entries(kept.results)) {
          // Nobody watches the tab of a change that was under way then: its item asks.
          const over = result === "running" || result === "handover" ? "unsure" : result;
          this.results.set(id, over);
        }
      }
    } catch (error) {
      this.deps.logError(error);
    }
    await this.toolbar();
  }

  /** Keeps the list and its results as they are now, for a background that restarts. */
  private keepLists() {
    const userId = this.listsUser;
    if (userId == null) {
      return;
    }
    const lists: KeptLists = {
      walk: this.walk == null ? null : { ...this.walk },
      results: Object.fromEntries(this.results),
    };
    this.save(userId, lists);
  }

  private save(userId: UserId, lists: KeptLists | null) {
    this.keeping = this.keeping
      .then(() => this.deps.lists?.save(userId, lists))
      .catch((error) => this.deps.logError(error));
  }

  /** What the change for an item last said, while it runs and after. For the item's card and tests. */
  status(cipherId?: string): PasswordChangeStatus | null {
    if (cipherId != null && this.last?.cipherId !== cipherId) {
      return null;
    }
    return this.last;
  }

  /** Whether a change is running in this tab. For tests. */
  isRunning(tabId: number): boolean {
    return this.run?.tabId === tabId;
  }

  /**
   * An extension page's request to start a change on an item. Answers whether
   * it started, and why not. Opens the new tab itself, so only that tab is
   * ever worked in.
   */
  async start(message: unknown, sender: chrome.runtime.MessageSender): Promise<StartAnswer> {
    const request = readStartRequest(message);
    if (request == null || !fromExtensionPage(sender)) {
      return { started: false, reason: "notAllowed" };
    }
    await this.ready;
    const epoch = this.epoch;
    if (request.walk) {
      // The list page starts only the login its list offers, for its account.
      const walking = await this.activeUnlockedUser();
      if (this.walk?.userId !== walking || this.offered() !== request.cipherId) {
        return { started: false, reason: "notAllowed" };
      }
      // Going on from a hand-over, which the list page says: that change ends as "can't tell", and
      // its item asks, wherever it was started from.
      const handedOver = this.run;
      if (handedOver?.phase === "handover") {
        await this.finish(handedOver, "unsure");
      }
    }
    if (this.run != null) {
      return { started: false, reason: "running" };
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null) {
      return { started: false, reason: "locked" };
    }
    const cipher = await this.cipherFor(userId, request.cipherId);
    if (cipher == null || !mayChangePassword(cipher, await this.organizationsAllowing(userId))) {
      return { started: false, reason: "notAllowed" };
    }
    if (!request.repromptPassed && (await this.deps.passwordRepromptRequired(cipher))) {
      return { started: false, reason: "reprompt" };
    }
    const start = await this.startPage(cipher);
    if (start == null) {
      return { started: false, reason: "noWebsite" };
    }
    if (this.epoch !== epoch) {
      return { started: false, reason: "locked" };
    }
    if (this.run != null) {
      return { started: false, reason: "running" };
    }
    const tab = await BrowserApi.createNewTab(start.url, true);
    if (tab?.id == null) {
      return { started: false, reason: "notAllowed" };
    }
    if (this.epoch !== epoch) {
      // Locked while the tab opened: it stays as any other tab, and nothing works in it.
      return { started: false, reason: "locked" };
    }
    const now = this.now();
    this.run = {
      tabId: tab.id,
      cipherId: cipher.id,
      userId,
      site: hostOf(start.url),
      origin: originOf(start.url)!,
      oldPassword: cipher.login.password,
      recipe: start.recipe,
      step: 0,
      phase: "finding",
      findUntil: now + FIND_FORM_MS,
      watchUntil: 0,
      loadedAt: null,
      saved: false,
      pendingFill: null,
      navigatedSinceFill: false,
      shownNote: null,
      saving: false,
      walk: request.walk,
      stopRequested: null,
      nextReadAt: 0,
    };
    this.useLists(userId);
    if (request.walk) {
      this.wentOn(cipher.id);
    }
    this.setStatus(this.run, "finding", true);
    this.ticker ??= setInterval(() => this.trigger(), TICK_MS);
    return { started: true };
  }

  /**
   * The web vault hands over a login with the list it's on. Taken only from
   * the top frame of a page at the account's own web vault, while it's
   * unlocked, for one of that account's logins the person may change. It
   * starts nothing: it keeps the list and opens the extension's own list
   * page, where the person starts the change with a click. Any other page
   * gets no answer (null), decided before anything else is looked at.
   */
  async handOff(
    message: unknown,
    sender: chrome.runtime.MessageSender,
  ): Promise<HandOffAnswer | null> {
    const refuse = (reason: HandOffRefusal): HandOffAnswer => ({ handedOver: false, reason });
    const epoch = this.epoch;
    if (!(await this.fromWebVault(sender))) {
      return null;
    }
    await this.ready;
    const request = readHandOffRequest(message);
    if (request == null) {
      return refuse("notAllowed");
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null) {
      return refuse("locked");
    }
    if (this.run != null && this.run.phase !== "handover") {
      return refuse("running");
    }
    const ciphers = await this.deps.cipherService.getAllDecrypted(userId);
    const byId = new Map(ciphers.map((c) => [c.id, c]));
    if (!byId.has(request.cipherId)) {
      return refuse("otherAccount");
    }
    const allows = await this.organizationsAllowing(userId);
    const may = (id: string) => mayChangePassword(byId.get(id), allows);
    if (!may(request.cipherId)) {
      return refuse("notAllowed");
    }
    const ids = request.ids.filter(may);
    if (this.epoch !== epoch) {
      // Locked, or another account, since the page asked.
      return refuse("locked");
    }
    this.useLists(userId);
    this.walk = {
      userId,
      list: request.list,
      ids: ids.includes(request.cipherId) ? ids : [request.cipherId],
      picked: request.cipherId,
      from: 0,
    };
    this.keepLists();
    try {
      await this.openWalkPage(sender.tab?.windowId);
    } catch (error) {
      this.deps.logError(error);
    }
    await this.toolbar();
    return { handedOver: true };
  }

  /**
   * The web vault asks how the logins it lists went: for the ids it names,
   * what this browser knows since it last unlocked. Only for the web vault
   * of the account that's unlocked; any other page gets no answer.
   */
  async resultsFor(
    message: unknown,
    sender: chrome.runtime.MessageSender,
  ): Promise<{ results: Record<string, WalkResult> } | null> {
    const epoch = this.epoch;
    if (!(await this.fromWebVault(sender))) {
      return null;
    }
    await this.ready;
    const request = readResultsRequest(message);
    const userId = await this.activeUnlockedUser();
    if (request == null || userId == null || this.epoch !== epoch) {
      return null;
    }
    const results: Record<string, WalkResult> = {};
    if (this.listsUser === userId) {
      for (const id of request.ids) {
        const result = this.results.get(id);
        if (result != null) {
          results[id] = result;
        }
      }
    }
    return { results };
  }

  /** The list, for the extension's list page: its logins and results, the next one, and a change running. */
  async walkState(sender: chrome.runtime.MessageSender): Promise<WalkState | null> {
    if (!fromExtensionPage(sender)) {
      return null;
    }
    await this.ready;
    const walk = this.walk;
    if (walk == null) {
      return null;
    }
    const run = this.run;
    return {
      list: walk.list,
      rows: walk.ids.map((cipherId) => ({ cipherId, result: this.results.get(cipherId) ?? null })),
      next: this.offered(),
      running:
        run == null
          ? null
          : {
              cipherId: run.cipherId,
              text: this.last?.cipherId === run.cipherId ? this.last.text : "",
              handedOver: run.phase === "handover",
            },
    };
  }

  /** The list page skips the login it offers. Answers whether it did. */
  async skip(message: unknown, sender: chrome.runtime.MessageSender): Promise<boolean> {
    const cipherId = (message as { cipherId?: unknown } | null)?.cipherId;
    if (!fromExtensionPage(sender) || typeof cipherId !== "string") {
      return false;
    }
    await this.ready;
    if (this.walk == null || this.offered() !== cipherId) {
      return false;
    }
    this.results.set(cipherId, "skipped");
    this.wentOn(cipherId);
    return true;
  }

  /** The list page is done with the list: it's forgotten, and the toolbar button opens the items. */
  async endWalk(sender: chrome.runtime.MessageSender): Promise<boolean> {
    if (!fromExtensionPage(sender)) {
      return false;
    }
    await this.ready;
    this.walk = null;
    this.keepLists();
    await this.toolbar();
    return true;
  }

  /** The login the list offers now: the one picked in the web vault, then the next one not done yet. */
  private offered(): string | null {
    const walk = this.walk;
    if (walk == null) {
      return null;
    }
    if (walk.picked != null) {
      return walk.picked;
    }
    return walk.ids.slice(walk.from).find((id) => this.notDone(id)) ?? null;
  }

  /** How many logins the list still offers, the one it offers now among them. */
  private left(): number {
    const walk = this.walk;
    if (walk == null) {
      return 0;
    }
    const rest = walk.ids.slice(walk.from).filter((id) => id !== walk.picked && this.notDone(id));
    return rest.length + (walk.picked != null ? 1 : 0);
  }

  /** A login the list still offers: nothing happened to it in this browser, or a change stopped with nothing changed. */
  private notDone(cipherId: string): boolean {
    const result = this.results.get(cipherId);
    return result == null || result === "stopped";
  }

  /** The list goes on after a login it started or skipped. */
  private wentOn(cipherId: string) {
    const walk = this.walk;
    if (walk == null) {
      return;
    }
    walk.picked = null;
    walk.from = walk.ids.indexOf(cipherId) + 1;
    this.keepLists();
    void this.toolbar();
  }

  /** The list and the results are this account's from now on; another account's are forgotten. */
  private useLists(userId: UserId) {
    if (this.listsUser !== userId) {
      this.walk = null;
      this.results.clear();
      this.listsUser = userId;
    }
  }

  /** Locked, signed out, or another account: the list and its results are gone, and nothing under way brings them back. */
  private forgetLists() {
    this.epoch++;
    if (this.listsUser != null) {
      this.save(this.listsUser, null);
    }
    const had = this.walk != null;
    this.walk = null;
    this.results.clear();
    this.listsUser = null;
    if (had) {
      void this.toolbar();
    }
  }

  /** The toolbar button opens the list page while the list offers a login, and the items otherwise. */
  private async toolbar() {
    try {
      await this.showWalkInToolbar(this.offered() != null);
    } catch (error) {
      this.deps.logError(error);
    }
  }

  /**
   * Whether a message came from the top frame of a page at the web vault of
   * the extension's account, by its origin exactly. The same whether the
   * account is locked or not, and never without an account.
   */
  private async fromWebVault(sender: chrome.runtime.MessageSender): Promise<boolean> {
    const page = webPageOf(sender);
    if (page == null) {
      return false;
    }
    try {
      const account = await firstValueFrom(
        this.deps.accountService.activeAccount$.pipe(getOptionalUserId),
      );
      const vault = account == null ? null : await this.webVaultOrigin(account);
      return vault != null && originOf(page) === vault;
    } catch (error) {
      this.deps.logError(error);
      return false;
    }
  }

  /**
   * The page a change opens, for the first of the item's https websites that
   * fills: a recipe's page, then the site's entry in the published list of
   * change-password pages, used only when that address is the item's own
   * site, then the site's /.well-known/change-password.
   */
  private async startPage(
    cipher: CipherView,
  ): Promise<{ url: string; recipe: PasswordChangeRecipe | null } | null> {
    const defaultMatch = await this.deps.defaultMatch();
    for (const website of cipher.login.uris ?? []) {
      const url = openAndFillUrl(website);
      if (url == null || !url.startsWith("https://")) {
        continue;
      }
      if ((website.match ?? defaultMatch) === UriMatchStrategy.Never) {
        continue;
      }
      const origin = originOf(url)!;
      const host = new URL(url).hostname;
      const recipe = this.recipeFor(host);
      const ownSite = async (page: string | null | undefined) =>
        page != null &&
        page.startsWith("https://") &&
        (originOf(page) === origin || (await this.deps.itemMatches(cipher, page))) &&
        !(await this.deps.isBlocked(page));
      if (await ownSite(recipe?.start)) {
        return { url: recipe!.start!, recipe };
      }
      const listed = this.changePageFor(host);
      if (await ownSite(listed)) {
        return { url: listed!, recipe };
      }
      const wellKnown = `${origin}/.well-known/change-password`;
      if (await ownSite(wellKnown)) {
        return { url: wellKnown, recipe };
      }
    }
    return null;
  }

  /** Whether a page is one the change may work on: the item's own site, over https, not blocked. */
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

  private async onCommitted(run: Run, url: string) {
    if (url === "about:blank") {
      return;
    }
    run.loadedAt = null;
    // A new page: it has no note of ours yet.
    run.shownNote = null;
    if (run.phase === "watching" || run.phase === "handover" || run.phase === "busy") {
      run.navigatedSinceFill = run.saved;
    }
    const cipher = await this.cipherFor(run.userId, run.cipherId);
    if (this.run !== run) {
      return;
    }
    if (cipher == null) {
      return this.stop(run, "gone");
    }
    if (!(await this.isSite(run, cipher, url))) {
      return this.stop(run, "elsewhere");
    }
  }

  /** Starts a look at the tab now, or right after the one running. */
  private trigger() {
    if (this.run == null) {
      return;
    }
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    void (async () => {
      try {
        do {
          this.again = false;
          await this.advance();
        } while (this.again && this.run != null);
      } catch (error) {
        this.deps.logError(error);
      } finally {
        this.busy = false;
      }
    })();
  }

  /** One look at the tab, and the next step if there is one. */
  private async advance(): Promise<void> {
    const run = this.run;
    if (run == null || run.phase === "busy") {
      return;
    }
    const now = this.now();
    if ((await this.activeUnlockedUser()) !== run.userId) {
      return this.stop(run, "locked");
    }
    const tab = await this.liveTab(run.tabId);
    if (tab?.id == null) {
      return this.stop(run, "closed");
    }
    const cipher = await this.cipherFor(run.userId, run.cipherId);
    if (cipher == null) {
      return this.stop(run, "gone");
    }
    const url = tab.url ?? "";
    if (originOf(url) == null) {
      // Still loading, or the empty page a new tab starts with.
      return this.overdue(run, now);
    }
    if (!(await this.isSite(run, cipher, url))) {
      return this.stop(run, "elsewhere");
    }
    if (this.run !== run) {
      return;
    }
    switch (run.phase) {
      case "finding":
        if (now > run.findUntil) {
          return this.stop(run, "timeout");
        }
        // Only the tab in front, and only a page that finished loading.
        if (!tab.active || tab.status !== "complete" || now < run.nextReadAt) {
          return;
        }
        return this.find(run, tab, cipher);
      case "fill":
        if (!tab.active) {
          return this.overdue(run, now);
        }
        return this.fillNow(run, tab);
      case "watching":
      case "handover":
        if (now > run.watchUntil) {
          return this.finish(run, "unsure");
        }
        if (tab.status !== "complete") {
          return;
        }
        return this.watch(run, tab);
    }
  }

  /** A change waiting on the tab past its time stops (before the save) or asks (after). */
  private async overdue(run: Run, now: number) {
    if (run.phase === "finding" && now > run.findUntil) {
      return this.stop(run, "timeout");
    }
    if (run.phase === "fill" && now > run.findUntil) {
      return this.finish(run, "unsure");
    }
    if ((run.phase === "watching" || run.phase === "handover") && now > run.watchUntil) {
      return this.finish(run, "unsure");
    }
  }

  /**
   * Asks the page. A read or a note puts the content script there first if
   * nothing answers. A fill, a step, or a look never does: one that went
   * unanswered may have pressed something, and the page now in the tab is
   * another one, which must never get it a second time.
   */
  private async ask<T>(
    run: Run,
    message: object,
    inject = false,
  ): Promise<T | Mismatch | undefined> {
    let answer = await this.deps.send(run.tabId, message);
    if (answer === undefined && inject && this.run === run) {
      await this.deps.inject(run.tabId);
      answer = await this.deps.send(run.tabId, message);
    }
    return answer as T | Mismatch | undefined;
  }

  private async read(run: Run, tab: chrome.tabs.Tab): Promise<PageReading | null> {
    const answer = await this.ask<PageReading>(
      run,
      { command: PAGE_READ, url: tab.url, recipe: run.recipe, step: run.step },
      true,
    );
    if (answer == null || isMismatch(answer) || this.run !== run) {
      return null;
    }
    return answer;
  }

  /** Looks for the change-password form, and changes the password when it's there. */
  private async find(run: Run, tab: chrome.tabs.Tab, cipher: CipherView) {
    const reading = await this.read(run, tab);
    if (reading == null) {
      return;
    }
    // A page without the form is read again in a moment, sooner when it loads or comes to the front.
    run.nextReadAt = this.now() + READ_AGAIN_MS;
    if (reading.form === "form") {
      return this.change(run, tab, cipher, reading);
    }
    if (reading.stepReady) {
      const answer = await this.ask<{ clicked: boolean }>(run, {
        command: PAGE_STEP,
        url: tab.url,
        recipe: run.recipe,
        step: run.step,
      });
      if (answer != null && !isMismatch(answer) && answer.clicked) {
        run.step++;
      }
      return;
    }
    if (reading.form === "noCurrent") {
      return this.stop(run, "noCurrent");
    }
    if (reading.form === "ambiguous") {
      return this.stop(run, "ambiguous");
    }
    if (reading.captcha) {
      return this.note(run, "captchaFirst");
    }
    if (reading.form === "signIn") {
      return this.note(run, "signIn");
    }
    const drawing = run.loadedAt == null || this.now() - run.loadedAt < DRAWING_MS;
    return this.note(run, drawing ? "finding" : "noForm");
  }

  /**
   * The form is there: makes the new password to every rule, saves it to the
   * item, and only then fills the form (and presses its button, unless it
   * hands over).
   */
  private async change(run: Run, tab: chrome.tabs.Tab, cipher: CipherView, reading: PageReading) {
    run.phase = "busy";
    await this.note(run, "saving");
    let next: string | null;
    try {
      next = passwordForChange(await this.deps.generatePassword(), hostOf(tab.url!), [
        rulesForFields(reading.rules),
        recipeRules(run.recipe),
      ]);
    } catch (error) {
      this.deps.logError(error);
      next = null;
    }
    if (next == null) {
      return this.stop(run, "rules");
    }
    // The item as it is now: still the person's to change, with the password it had at the start.
    const fresh = await this.cipherFor(run.userId, run.cipherId);
    if (
      fresh == null ||
      !mayChangePassword(fresh, await this.organizationsAllowing(run.userId)) ||
      fresh.login.password !== run.oldPassword
    ) {
      return this.stop(run, "changedMeanwhile");
    }
    // The tab, still at that page and in front, right before the save.
    const before = await this.liveTab(run.tabId);
    if (this.run !== run) {
      return;
    }
    if (before?.url !== tab.url || !before.active) {
      run.phase = "finding";
      return;
    }
    run.saving = true;
    try {
      await this.deps.cipherService.updateWithServer(
        withNewPassword(fresh, next, run.site, new Date(this.now())),
        run.userId,
        fresh,
      );
    } catch (error) {
      this.deps.logError(error);
      run.saving = false;
      run.stopRequested = null;
      return this.stop(run, "saveFailed");
    }
    run.saving = false;
    run.saved = true;
    // An organization's item: its event log says the password changed this
    // way, not by hand (DESIGN.md, "Assisted password change", "Activity").
    if (fresh.organizationId != null) {
      try {
        await this.deps.collectEvent?.(PASSWORD_CHANGED_EVENT, fresh.id, fresh.organizationId);
      } catch (error) {
        this.deps.logError(error);
      }
    }
    if (run.stopRequested != null) {
      // Stopped while it saved: nothing went to the site, and the item asks.
      return this.stop(run, run.stopRequested);
    }
    const handover: NoteKey | null = reading.captcha
      ? "handoverCaptcha"
      : reading.codeField
        ? "handoverCode"
        : !reading.submitButton
          ? "handoverButton"
          : null;
    run.pendingFill = {
      url: tab.url!,
      next,
      submit: handover == null,
      handover: handover ?? "handoverButton",
    };
    run.phase = "fill";
    if (this.run !== run) {
      return;
    }
    const now = await this.liveTab(run.tabId);
    if (now?.active) {
      return this.fillNow(run, now);
    }
  }

  /** Fills the saved password into the form, in the tab in front, at the address that was read. */
  private async fillNow(run: Run, tab: chrome.tabs.Tab) {
    const fill = run.pendingFill;
    if (fill == null) {
      return;
    }
    if (tab.url !== fill.url) {
      // The page moved on between the save and the fill: nothing was filled.
      return this.finish(run, "unsure");
    }
    run.phase = "busy";
    run.pendingFill = null;
    const answer = await this.ask<FillAnswer>(run, {
      command: PAGE_FILL,
      url: fill.url,
      current: run.oldPassword,
      next: fill.next,
      submit: fill.submit,
      recipe: run.recipe,
    });
    if (this.run !== run) {
      return;
    }
    if (isMismatch(answer)) {
      // The page moved on before the fill: nothing was filled.
      return this.finish(run, "unsure");
    }
    if (answer == null) {
      // No answer: the press likely took the page away as it went. Watch what comes next.
      run.phase = "watching";
      run.navigatedSinceFill = true;
      run.watchUntil = this.now() + RESULT_MS;
      return;
    }
    if (!answer.filled || answer.invalid) {
      // Nothing went to the site: it still has the old password.
      return this.finish(run, "refused");
    }
    run.navigatedSinceFill = false;
    if (answer.submitted) {
      run.phase = "watching";
      run.watchUntil = this.now() + RESULT_MS;
      return this.note(run, "submitting");
    }
    run.phase = "handover";
    run.watchUntil = this.now() + HANDOVER_MS;
    // Handed over on purpose (a CAPTCHA, a code, a button it isn't sure of), or
    // meant to press and something else in the form must be filled first.
    if (!fill.submit) {
      return this.note(run, fill.handover);
    }
    return this.note(run, answer.restInvalid ? "handoverForm" : "handoverButton");
  }

  /** Looks at the page after the press (or while the person finishes) for the result. */
  private async watch(run: Run, tab: chrome.tabs.Tab) {
    const remaining = Math.max(0, run.watchUntil - this.now());
    let reading: PageReading | null;
    if (run.navigatedSinceFill) {
      // The page that came after: what it says as it arrives.
      reading = await this.read(run, tab);
      if (reading != null && !this.decisive(reading) && !reading.codeField) {
        const settled = run.loadedAt != null && this.now() - run.loadedAt >= NEXT_PAGE_MS;
        if (settled && run.phase === "watching") {
          return this.finish(run, "unsure");
        }
        return;
      }
    } else {
      const answer = await this.ask<PageReading>(run, {
        command: PAGE_WATCH,
        url: tab.url,
        ms: Math.min(remaining, WATCH_CHUNK_MS),
        recipe: run.recipe,
      });
      reading = answer == null || isMismatch(answer) ? null : answer;
      if (reading != null && !reading.filledHere) {
        // The content script answering isn't the one that filled: a page came after.
        run.navigatedSinceFill = true;
      }
    }
    if (reading == null || this.run !== run) {
      return;
    }
    return this.judge(run, reading);
  }

  private decisive(r: PageReading): boolean {
    return (
      r.changedMessage ||
      r.recipeChanged ||
      r.recipeRefused ||
      ((r.errorMessage || r.invalidField) && r.form === "form") ||
      r.captcha ||
      r.codeField ||
      r.confirmMessage
    );
  }

  /** What the page says about the change. */
  private async judge(run: Run, r: PageReading) {
    if (r.recipeChanged || r.changedMessage) {
      return this.finish(run, "changed");
    }
    if (r.recipeRefused || ((r.errorMessage || r.invalidField) && r.form === "form")) {
      return this.finish(run, "refused");
    }
    const handover: NoteKey | null = r.captcha
      ? "handoverCaptcha"
      : r.codeField
        ? "handoverCode"
        : r.confirmMessage
          ? "handoverEmail"
          : null;
    if (handover != null) {
      if (run.phase !== "handover") {
        run.phase = "handover";
        run.watchUntil = this.now() + HANDOVER_MS;
      }
      return this.note(run, handover);
    }
    // A same-page look that came back with nothing: the form went away without a word.
    if (run.phase === "watching" && r.form !== "form" && !run.navigatedSinceFill) {
      return this.finish(run, "unsure");
    }
  }

  /**
   * Ends a change whose new password is saved: takes the marker off when the
   * site said it changed, or leaves it saying refused or unsure, so the item
   * asks. If that save fails, the marker still says pending, which asks too.
   */
  private async finish(run: Run, result: PasswordChangeState | "changed") {
    if (this.run !== run) {
      return;
    }
    this.run = null;
    this.stopTicking();
    const key: NoteKey =
      result === "changed" ? "changed" : result === "refused" ? "refused" : "unsure";
    try {
      const fresh = await this.cipherFor(run.userId, run.cipherId);
      const updated =
        fresh == null
          ? null
          : result === "changed"
            ? withChangeConfirmed(fresh)
            : withChangeState(fresh, result === "pending" ? "unsure" : result);
      if (fresh != null && updated != null && (await this.activeUnlockedUser()) === run.userId) {
        await this.deps.cipherService.updateWithServer(updated, run.userId, fresh);
      }
    } catch (error) {
      this.deps.logError(error);
    }
    await this.note(run, key, false, result === "pending" ? "unsure" : result);
  }

  /**
   * Stops a change. Before the save, nothing was changed, and the note says
   * why. After it, the item keeps both passwords and asks.
   */
  private async stop(run: Run, reason: StopReason) {
    if (this.run !== run) {
      return;
    }
    if (run.saving) {
      // The save decides: the change stops right after it.
      run.stopRequested ??= reason;
      return;
    }
    if (run.saved) {
      if (reason === "elsewhere" || reason === "closed" || reason === "locked") {
        this.run = null;
        this.stopTicking();
        // Locked or elsewhere: nothing more can be saved or shown on that page.
        this.setStatus(
          run,
          reason === "locked" ? "lockedAfterSave" : "elsewhereAfterSave",
          false,
          "unsure",
        );
        if (reason !== "locked") {
          await this.saveState(run, "unsure");
        }
        return;
      }
      return this.finish(run, "unsure");
    }
    this.run = null;
    this.stopTicking();
    // A note on another site would tell it something: only the item's own site gets one.
    const quiet = reason === "elsewhere" || reason === "closed";
    await this.note(run, `stopped.${reason}`, false, "stopped", quiet);
  }

  private async saveState(run: Run, state: PasswordChangeState) {
    try {
      const fresh = await this.cipherFor(run.userId, run.cipherId);
      const updated = fresh == null ? null : withChangeState(fresh, state);
      if (fresh != null && updated != null) {
        await this.deps.cipherService.updateWithServer(updated, run.userId, fresh);
      }
    } catch (error) {
      this.deps.logError(error);
    }
  }

  private stopTicking() {
    if (this.ticker != null && this.run == null) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  private setStatus(
    run: Run,
    note: NoteKey,
    running: boolean,
    result?: PasswordChangeStatus["result"],
  ): string {
    const text = this.deps.t(NOTE_MESSAGES[note], run.site);
    const outcome = walkResultOf(note, result);
    if (run.userId === this.listsUser) {
      this.results.set(run.cipherId, outcome);
      this.keepLists();
    }
    const next = this.nextLine(run, outcome);
    this.last = { cipherId: run.cipherId, tabId: run.tabId, running, note, text, result };
    if (next != null) {
      this.last.next = next;
    }
    return text;
  }

  /**
   * The note's line about the list's next login, once a change from the list
   * ends or hands over: how many are left, and the toolbar button. Never the
   * next login's name, which isn't this site's to see.
   */
  private nextLine(run: Run, outcome: WalkResult): string | undefined {
    if (!run.walk || outcome === "running" || this.walk?.userId !== run.userId) {
      return undefined;
    }
    const left = this.left();
    if (left === 0) {
      return undefined;
    }
    return this.deps.t(
      "keykeeperPasswordChangeNoteNext",
      String(left),
      this.deps.t("keykeeperProductName"),
    );
  }

  /** Says what's happening on the page, and remembers it for the item's card. */
  private async note(
    run: Run,
    key: NoteKey,
    running = this.run === run,
    result?: PasswordChangeStatus["result"],
    quiet = false,
  ) {
    const text = this.setStatus(run, key, running, result);
    const next = this.last?.next ?? null;
    if (quiet || run.shownNote === key) {
      return;
    }
    try {
      const tab = await this.liveTab(run.tabId);
      if (tab?.url == null || originOf(tab.url) == null) {
        return;
      }
      // Only the page that's still the item's own site gets a note.
      const cipher = await this.cipherFor(run.userId, run.cipherId);
      if (cipher == null || !(await this.isSite(run, cipher, tab.url))) {
        return;
      }
      const shown = await this.ask(
        run,
        {
          command: PAGE_NOTE,
          title: this.deps.t("keykeeperPasswordChangeNoteTitle"),
          text,
          next,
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

  private async liveTab(tabId: number): Promise<chrome.tabs.Tab | undefined> {
    return (await BrowserApi.getTab(tabId)?.catch((): undefined => undefined)) ?? undefined;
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
