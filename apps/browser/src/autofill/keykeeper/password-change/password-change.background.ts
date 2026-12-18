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
//
// "Change several" runs a batch with one start, from the extension's own
// pages and with the master password entered right then: at most 50 logins,
// one site at a time, each a change as above, in a window of its own that
// the person sees. A site that needs the person stays open in its tab, its
// change carrying on when they finish, and the batch goes on to the next.
// Closing the window, Stop, or locking stops it all (DESIGN.md, "Change
// several").

import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import {
  UriMatchStrategy,
  UriMatchStrategySetting,
} from "@bitwarden/common/models/domain/domain-service";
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
  BATCH_MAX,
  BatchAnswer,
  BatchRefusal,
  BatchResult,
  BatchState,
  PAGE_CODE,
  PAGE_SIGN_IN,
  PersonAsk,
  PressAnswer,
  StartRefusal,
  StopSign,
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
/** How long a batch's site that waits for the person stays open for them, while its window does. */
export const PARKED_MS = 60 * 60_000;
/** The browser notification a batch shows, which each newer one replaces. */
export const BATCH_NOTIFICATION = "keykeeper-password-change-batch";
/** The most times a batch's change signs in, or gives a password asked for again, for one site. */
const MAX_SIGN_INS = 2;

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
  | "saveFailed"
  // A batch's site said to stop, or showed a new CAPTCHA after a press: it isn't tried again.
  | Blocked;

/** A batch's site's sign to stop at once and never try again. */
type Blocked = StopSign | "newCaptcha";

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
  | "lockedAfterSave"
  // A batch's hand-overs, naming what the site wants.
  | "handoverAuthenticator"
  | "handoverSms"
  | "handoverEmailCode"
  | "handoverPush"
  | "handoverSecurityKey"
  | "handoverPasskey"
  | "handoverDevice";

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
  "stopped.tooMany": "keykeeperPasswordChangeBlockedTooMany",
  "stopped.accountLocked": "keykeeperPasswordChangeBlockedAccountLocked",
  "stopped.suspicious": "keykeeperPasswordChangeBlockedSuspicious",
  "stopped.newCaptcha": "keykeeperPasswordChangeBlockedNewCaptcha",
  handoverAuthenticator: "keykeeperPasswordChangeHandoverAuthenticator",
  handoverSms: "keykeeperPasswordChangeHandoverSms",
  handoverEmailCode: "keykeeperPasswordChangeHandoverEmailCode",
  handoverPush: "keykeeperPasswordChangeHandoverPush",
  handoverSecurityKey: "keykeeperPasswordChangeHandoverSecurityKey",
  handoverPasskey: "keykeeperPasswordChangeHandoverPasskey",
  handoverDevice: "keykeeperPasswordChangeHandoverDevice",
};

/** A batch's hand-over note for what the page asks the person for. */
const ASK_NOTES: Record<PersonAsk, NoteKey> = {
  sms: "handoverSms",
  emailCode: "handoverEmailCode",
  push: "handoverPush",
  securityKey: "handoverSecurityKey",
  passkey: "handoverPasskey",
  emailLink: "handoverEmail",
  device: "handoverDevice",
};

/** What the person has to do on a batch's site that waits for them, by its note, for the batch's page to group them. */
const WAITING_FOR: Partial<Record<NoteKey, string>> = {
  signIn: "keykeeperChangeSeveralNeedSignIn",
  noForm: "keykeeperChangeSeveralNeedPage",
  captchaFirst: "keykeeperChangeSeveralNeedCaptcha",
  handoverCaptcha: "keykeeperChangeSeveralNeedCaptcha",
  handoverCode: "keykeeperChangeSeveralNeedCode",
  handoverAuthenticator: "keykeeperChangeSeveralNeedCode",
  handoverSms: "keykeeperChangeSeveralNeedSms",
  handoverEmailCode: "keykeeperChangeSeveralNeedEmailCode",
  handoverEmail: "keykeeperChangeSeveralNeedEmailLink",
  handoverPush: "keykeeperChangeSeveralNeedApprove",
  handoverDevice: "keykeeperChangeSeveralNeedApprove",
  handoverSecurityKey: "keykeeperChangeSeveralNeedKey",
  handoverPasskey: "keykeeperChangeSeveralNeedKey",
  handoverForm: "keykeeperChangeSeveralNeedFinish",
  handoverButton: "keykeeperChangeSeveralNeedFinish",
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
  /** The batch it's part of, from "Change several". */
  batch: Batch | null;
  /** A look at its tab is going on: another waits for it. */
  looking: boolean;
  /** Something asked for another look while one went on. */
  lookAgain: boolean;
  /** A batch's change signed in (or gave the password asked for again) this many times. */
  signIns: number;
  /** The pages a batch's change entered an authenticator code on: never twice on one. */
  codesEntered: Set<string>;
  /** The change pressed a button on the site: a CAPTCHA that shows after that is a new one. */
  pressed: boolean;
  /** A batch's site said to stop: the report says why. */
  blocked: Blocked | null;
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

/**
 * A list the web vault handed over, kept in the background's memory only, for
 * the account that was unlocked then.
 */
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

/** A batch from "Change several", in the background's memory only, for the account unlocked then. */
type Batch = {
  userId: UserId;
  /** The window it opened and works in. */
  windowId: number;
  /** The batch's page, the window's first tab. */
  pageTabId: number | null;
  /** The logins, in the order picked. */
  ids: string[];
  /** The next login to start. */
  at: number;
  /** How each login went, and why one was skipped (a message's key). */
  outcomes: Map<string, { result: BatchResult; reason: string | null }>;
  stopped: boolean;
  /** Its end was told in a notification. */
  announced: boolean;
};

/** Notes that mean a batch's site needs the person: it stays open for them, and the batch goes on. */
const WAITING_NOTES: ReadonlySet<string> = new Set(Object.keys(WAITING_FOR));

/** Why a batch's login didn't start, as the report says it. */
const NOT_STARTED: Record<StartRefusal, string> = {
  running: "keykeeperPasswordChangeNotStartedRunning",
  notAllowed: "keykeeperPasswordChangeNotStartedNotAllowed",
  noWebsite: "keykeeperPasswordChangeNotStartedNoWebsite",
  locked: "keykeeperPasswordChangeNotStartedLocked",
  reprompt: "keykeeperPasswordChangeNotStartedReprompt",
};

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
  /** Opens the extension's list page in a window of its own, beside the given window. */
  openWalkPage?: (windowId: number | undefined) => Promise<void>;
  /** Points the toolbar button at the list page, or back at the items. */
  showWalkInToolbar?: (show: boolean) => Promise<void>;
  /** Whether the account has a master password, to confirm a batch with. Without it, no batch starts. */
  hasMasterPassword?: () => Promise<boolean>;
  /**
   * Opens a batch's window: a normal one, focused, not minimized, placed by
   * the browser, with the batch's page in its first tab. Null when it can't.
   */
  openBatchWindow?: () => Promise<{ windowId: number; pageTabId: number | null } | null>;
  /** Opens a site in a new tab of the batch's window, in front. */
  openTabIn?: (windowId: number, url: string) => Promise<chrome.tabs.Tab | undefined>;
  /** Closes a batch's site tab once its result is in. */
  closeTab?: (tabId: number) => Promise<void>;
  /** Brings a tab to the front of its window. */
  showTab?: (tabId: number) => Promise<void>;
  /** Whether a window is in sight: still there, and not minimized. */
  windowShown?: (windowId: number) => Promise<boolean>;
  /** Shows a browser notification, in place of an earlier one with the same id. */
  notify?: (id: string, title: string, message: string) => Promise<void>;
  /** The login's current authenticator code, from its authenticator key; null without one. */
  totpCode?: (cipher: CipherView) => Promise<string | null>;
  /** Whether a sign-in check is running: a change waits for it (DESIGN.md, "Check sign-in"). */
  checkRunning?: () => boolean;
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
export function webPageOf(sender: chrome.runtime.MessageSender | undefined): string | null {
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

/** Reads a batch's start: its logins and whether the page asked for the master password right then. */
export function readBatchRequest(message: unknown): { ids: string[]; verified: boolean } | null {
  const m = message as { ids?: unknown; verified?: unknown } | null;
  if (
    m == null ||
    !Array.isArray(m.ids) ||
    m.ids.length === 0 ||
    !m.ids.every((id) => typeof id === "string" && id !== "" && id.length <= 64)
  ) {
    return null;
  }
  return { ids: [...new Set(m.ids as string[])], verified: m.verified === true };
}

/** How a batch's login reads on its report, by the change's last word. */
function batchResultOf(note: NoteKey, result: PasswordChangeStatus["result"]): BatchResult {
  switch (result) {
    case "changed":
    case "refused":
      return result;
    case "unsure":
    case "pending":
      return "unsure";
    case "stopped":
      return "skipped";
  }
  return WAITING_NOTES.has(note) ? "waiting" : "running";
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
  /** The change the background drives now. */
  private run: Run | null = null;
  /** A batch's sites waiting for the person, by tab: their changes carry on when the person finishes. */
  private readonly parked = new Map<number, Run>();
  /** The batch from "Change several", while there is one. */
  private batch: Batch | null = null;
  /** The batch's next login is being started. */
  private startingNext = false;
  private last: PasswordChangeStatus | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  /** The list the web vault handed over last, if the person hasn't said they're done with it. */
  private walk: Walk | null = null;
  /** How each login's change went in this browser, by id, for the account in `listsUser`. */
  private readonly results = new Map<string, WalkResult>();
  /** The account the list and the results are for. Locking or switching accounts forgets both. */
  private listsUser: UserId | null = null;
  private readonly now: () => number;
  private readonly organizationsAllowing: (
    userId: UserId,
  ) => Promise<(organizationId: string) => boolean>;
  private readonly recipeFor: (host: string) => PasswordChangeRecipe | null;
  private readonly changePageFor: (host: string) => string | null;
  private readonly webVaultOrigin: (userId: UserId) => Promise<string | null>;
  private readonly openWalkPage: (windowId: number | undefined) => Promise<void>;
  private readonly showWalkInToolbar: (show: boolean) => Promise<void>;
  private readonly hasMasterPassword: () => Promise<boolean>;
  private readonly openBatchWindow: () => Promise<{
    windowId: number;
    pageTabId: number | null;
  } | null>;
  private readonly openTabIn: (
    windowId: number,
    url: string,
  ) => Promise<chrome.tabs.Tab | undefined>;
  private readonly closeTab: (tabId: number) => Promise<void>;
  private readonly showTab: (tabId: number) => Promise<void>;
  private readonly windowShown: (windowId: number) => Promise<boolean>;
  private readonly notify: (id: string, title: string, message: string) => Promise<void>;
  private readonly totpCode: (cipher: CipherView) => Promise<string | null>;

  constructor(private readonly deps: PasswordChangeDependencies) {
    this.now = deps.now ?? (() => Date.now());
    this.organizationsAllowing = deps.organizationsAllowing ?? (async () => allowedIn([]));
    this.recipeFor = deps.recipeFor ?? ((host) => recipeForHost(host));
    this.changePageFor = deps.changePageFor ?? ((host) => changePasswordUrlFor(host));
    this.webVaultOrigin = deps.webVaultOrigin ?? (async () => null);
    this.openWalkPage = deps.openWalkPage ?? (async () => {});
    this.showWalkInToolbar = deps.showWalkInToolbar ?? (async () => {});
    this.hasMasterPassword = deps.hasMasterPassword ?? (async () => false);
    this.openBatchWindow = deps.openBatchWindow ?? (async () => null);
    this.openTabIn = deps.openTabIn ?? (async () => undefined);
    this.closeTab = deps.closeTab ?? (async () => {});
    this.showTab = deps.showTab ?? (async () => {});
    this.windowShown = deps.windowShown ?? (async () => true);
    this.notify = deps.notify ?? (async () => {});
    this.totpCode = deps.totpCode ?? (async () => null);
  }

  init() {
    BrowserApi.addListener(chrome.tabs.onRemoved, (tabId: number) => {
      const run = this.runFor(tabId);
      if (run != null) {
        void this.stop(run, "closed");
      }
    });
    BrowserApi.addListener(
      chrome.tabs.onUpdated,
      (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => {
        const run = this.runFor(tabId);
        if (run == null) {
          return;
        }
        if (changeInfo.status === "loading") {
          run.loadedAt = null;
        }
        if (changeInfo.status === "complete") {
          run.loadedAt = this.now();
          run.nextReadAt = 0;
          this.trigger(run);
        }
      },
    );
    BrowserApi.addListener(chrome.tabs.onActivated, ({ tabId }: chrome.tabs.OnActivatedInfo) => {
      const run = this.runFor(tabId);
      if (run != null) {
        run.nextReadAt = 0;
        this.trigger(run);
      }
    });
    if (chrome.webNavigation?.onCommitted != null) {
      BrowserApi.addListener(
        chrome.webNavigation.onCommitted,
        (details: chrome.webNavigation.WebNavigationTransitionCallbackDetails) => {
          const run = details.frameId === 0 ? this.runFor(details.tabId) : null;
          if (run != null) {
            void this.onCommitted(run, details.url);
          }
        },
      );
    }
    // Closing a batch's window stops the batch at once.
    if (chrome.windows?.onRemoved != null) {
      BrowserApi.addListener(chrome.windows.onRemoved, (windowId: number) => {
        if (this.batch?.windowId === windowId) {
          void this.stopBatch(this.batch);
        }
      });
    }
    // Locking, signing out, or switching accounts stops every change, and
    // forgets the list, the batch, and their results.
    this.deps.authService.activeAccountStatus$.subscribe((status) => {
      if (status !== AuthenticationStatus.Unlocked) {
        this.stopAll("locked");
        this.forgetLists();
      }
    });
    this.deps.accountService.activeAccount$.subscribe((account) => {
      for (const run of this.allRuns()) {
        if (account?.id !== run.userId) {
          void this.stop(run, "locked");
        }
      }
      if (this.listsUser != null && account?.id !== this.listsUser) {
        this.forgetLists();
      }
      if (this.batch != null && account?.id !== this.batch.userId) {
        this.forgetLists();
      }
    });
    // A background that just started has no list: the toolbar button opens the items.
    void this.toolbar();
  }

  /** What the change for an item last said, while it runs and after. For the item's card and tests. */
  status(cipherId?: string): PasswordChangeStatus | null {
    if (cipherId != null && this.last?.cipherId !== cipherId) {
      return null;
    }
    return this.last;
  }

  /** Whether a change is running in this tab, driven or waiting for the person. For tests. */
  isRunning(tabId: number): boolean {
    return this.runFor(tabId) != null;
  }

  /** The change working in a tab: the one driven now, or a batch's site waiting for the person. */
  private runFor(tabId: number): Run | null {
    return this.run?.tabId === tabId ? this.run : (this.parked.get(tabId) ?? null);
  }

  /** Every change going on. */
  private allRuns(): Run[] {
    return [...(this.run != null ? [this.run] : []), ...this.parked.values()];
  }

  /** Whether a change is still going on: one ended, or replaced, is never acted on again. */
  private alive(run: Run): boolean {
    return this.run === run || this.parked.get(run.tabId) === run;
  }

  /** Takes an ended change off. */
  private drop(run: Run) {
    if (this.run === run) {
      this.run = null;
    } else if (this.parked.get(run.tabId) === run) {
      this.parked.delete(run.tabId);
    }
  }

  /** Stops every change going on, and the batch. */
  private stopAll(reason: StopReason) {
    if (this.batch != null) {
      this.batch.stopped = true;
    }
    for (const run of this.allRuns()) {
      void this.stop(run, reason);
    }
  }

  /** Whether a change, a batch, or a list's start would have to wait: for a sign-in check, too. */
  isBusy(): boolean {
    return this.busyWithChanges();
  }

  /** Whether changes are going on, or a batch still has logins to start: nothing else starts meanwhile. */
  private busyWithChanges(): boolean {
    const batch = this.batch;
    return (
      this.deps.checkRunning?.() === true ||
      this.run != null ||
      this.parked.size > 0 ||
      (batch != null && !batch.stopped && batch.at < batch.ids.length)
    );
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
    if (request.walk) {
      // The list page starts only the login its list offers, for its account.
      const walking = await this.activeUnlockedUser();
      if (this.walk?.userId !== walking || this.offered() !== request.cipherId) {
        return { started: false, reason: "notAllowed" };
      }
      // Going on from a hand-over: that change ends as "can't tell", and its item asks.
      const handedOver = this.run;
      if (handedOver?.walk === true && handedOver.phase === "handover") {
        await this.finish(handedOver, "unsure");
      }
    }
    if (this.busyWithChanges()) {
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
    return this.open(userId, cipher, request.walk, null);
  }

  /**
   * Opens the change's own new tab, at the page it starts from, and starts
   * it: in front, in a window of the browser's choosing, or in the batch's
   * window for a batch's login.
   */
  private async open(
    userId: UserId,
    cipher: CipherView,
    walk: boolean,
    batch: Batch | null,
  ): Promise<StartAnswer> {
    const start = await this.startPage(cipher);
    if (start == null) {
      return { started: false, reason: "noWebsite" };
    }
    if (this.run != null || (batch == null && this.busyWithChanges())) {
      return { started: false, reason: "running" };
    }
    const tab =
      batch == null
        ? await BrowserApi.createNewTab(start.url, true)
        : await this.openTabIn(batch.windowId, start.url);
    if (tab?.id == null) {
      return { started: false, reason: "notAllowed" };
    }
    if (this.run != null || (batch != null && (this.batch !== batch || batch.stopped))) {
      // Something else started, or the batch stopped, while the tab opened: it's left as it is.
      return { started: false, reason: "running" };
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
      walk,
      batch,
      looking: false,
      lookAgain: false,
      signIns: 0,
      codesEntered: new Set(),
      pressed: false,
      blocked: null,
      stopRequested: null,
      nextReadAt: 0,
    };
    this.useLists(userId);
    if (walk) {
      this.wentOn(cipher.id);
    }
    this.setStatus(this.run, "finding", true);
    this.ticker ??= setInterval(() => this.trigger(), TICK_MS);
    return { started: true };
  }

  /**
   * The web vault hands over a login with the list it's on. Taken only from
   * the top frame of a page at the web vault of the account that's unlocked,
   * for one of that account's logins the person may change. It starts
   * nothing: it keeps the list and opens the extension's own list page,
   * where the person starts the change with a click.
   */
  async handOff(message: unknown, sender: chrome.runtime.MessageSender): Promise<HandOffAnswer> {
    const refuse = (reason: HandOffRefusal): HandOffAnswer => ({ handedOver: false, reason });
    const request = readHandOffRequest(message);
    const page = webPageOf(sender);
    if (request == null || page == null) {
      return refuse("notAllowed");
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null) {
      return refuse("locked");
    }
    if (!(await this.fromWebVault(userId, page))) {
      return refuse("otherAccount");
    }
    if ((this.run != null && this.run.phase !== "handover") || this.parked.size > 0) {
      return refuse("running");
    }
    if (this.batch != null && !this.batch.stopped && this.batch.at < this.batch.ids.length) {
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
    this.useLists(userId);
    this.walk = {
      userId,
      list: request.list,
      ids: ids.includes(request.cipherId) ? ids : [request.cipherId],
      picked: request.cipherId,
      from: 0,
    };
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
   * of the account that's unlocked.
   */
  async resultsFor(
    message: unknown,
    sender: chrome.runtime.MessageSender,
  ): Promise<{ results: Record<string, WalkResult> } | null> {
    const request = readResultsRequest(message);
    const page = webPageOf(sender);
    if (request == null || page == null) {
      return null;
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null || !(await this.fromWebVault(userId, page))) {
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
  walkState(sender: chrome.runtime.MessageSender): WalkState | null {
    const walk = this.walk;
    if (!fromExtensionPage(sender) || walk == null) {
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
    if (
      !fromExtensionPage(sender) ||
      typeof cipherId !== "string" ||
      this.walk == null ||
      this.offered() !== cipherId
    ) {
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
    this.walk = null;
    await this.toolbar();
    return true;
  }

  /**
   * "Change several": starts a batch, from the extension's own pages only,
   * once the page asked for the master password right then, for an account
   * that has one; at most 50 logins, and not while other changes go on. It
   * opens the batch's window, in sight, and starts the first login there.
   */
  async startBatch(message: unknown, sender: chrome.runtime.MessageSender): Promise<BatchAnswer> {
    const refuse = (reason: BatchRefusal): BatchAnswer => ({ started: false, reason });
    const request = readBatchRequest(message);
    if (request == null || !fromExtensionPage(sender)) {
      return refuse("notAllowed");
    }
    if (!request.verified) {
      return refuse("verify");
    }
    if (request.ids.length > BATCH_MAX) {
      return refuse("tooMany");
    }
    if (this.busyWithChanges()) {
      return refuse("running");
    }
    const userId = await this.activeUnlockedUser();
    if (userId == null) {
      return refuse("locked");
    }
    if (!(await this.hasMasterPassword())) {
      return refuse("noMasterPassword");
    }
    const ciphers = await this.deps.cipherService.getAllDecrypted(userId);
    const byId = new Map(ciphers.map((c) => [c.id, c]));
    const allows = await this.organizationsAllowing(userId);
    if (!request.ids.some((id) => mayChangePassword(byId.get(id), allows))) {
      return refuse("notAllowed");
    }
    let opened: { windowId: number; pageTabId: number | null } | null = null;
    try {
      opened = await this.openBatchWindow();
    } catch (error) {
      this.deps.logError(error);
    }
    if (opened == null) {
      return refuse("window");
    }
    if (this.busyWithChanges()) {
      return refuse("running");
    }
    this.useLists(userId);
    this.batch = {
      userId,
      windowId: opened.windowId,
      pageTabId: opened.pageTabId,
      ids: request.ids,
      at: 0,
      outcomes: new Map(),
      stopped: false,
      announced: false,
    };
    void this.nextInBatch();
    return { started: true };
  }

  /** The batch, for its page: each login with how it went, and whether it's done or stopped. */
  batchState(sender: chrome.runtime.MessageSender): BatchState | null {
    const batch = this.batch;
    if (!fromExtensionPage(sender) || batch == null) {
      return null;
    }
    return {
      rows: batch.ids.map((cipherId) => {
        const outcome = batch.outcomes.get(cipherId);
        return { cipherId, result: outcome?.result ?? null, reason: outcome?.reason ?? null };
      }),
      done: batch.stopped || (batch.at >= batch.ids.length && this.run?.batch !== batch),
      stopped: batch.stopped,
    };
  }

  /** Stop, on the batch's page: the batch stops at once, as closing its window does. */
  async stopBatchFrom(sender: chrome.runtime.MessageSender): Promise<boolean> {
    if (!fromExtensionPage(sender) || this.batch == null) {
      return false;
    }
    await this.stopBatch(this.batch);
    return true;
  }

  /**
   * Stops a batch at once: nothing more starts, and every change it has
   * going stops as a single change does (an item whose new password was
   * saved keeps both and asks). Its report stays until the extension locks.
   */
  private async stopBatch(batch: Batch) {
    if (batch.stopped) {
      return;
    }
    batch.stopped = true;
    for (const cipherId of batch.ids.slice(batch.at)) {
      batch.outcomes.set(cipherId, {
        result: "skipped",
        reason: "keykeeperChangeSeveralNotStarted",
      });
    }
    batch.at = batch.ids.length;
    const going = this.allRuns().filter((r) => r.batch === batch);
    await Promise.all(going.map((r) => this.stop(r, "closed")));
  }

  /**
   * Starts the batch's next login, one at a time: only while nothing else is
   * driven. A login it can't start is skipped with the reason, and the next
   * one tried. At the end, the batch's page comes to the front and a
   * notification says how it went.
   */
  private async nextInBatch(): Promise<void> {
    const batch = this.batch;
    if (batch == null || batch.stopped || this.run != null || this.startingNext) {
      return;
    }
    this.startingNext = true;
    try {
      while (
        this.batch === batch &&
        !batch.stopped &&
        this.run == null &&
        batch.at < batch.ids.length
      ) {
        const cipherId = batch.ids[batch.at++];
        const answer = await this.startInBatch(batch, cipherId);
        if (answer.started) {
          return;
        }
        batch.outcomes.set(cipherId, { result: "skipped", reason: NOT_STARTED[answer.reason] });
      }
    } finally {
      this.startingNext = false;
    }
    if (this.batch === batch && !batch.stopped && this.run == null && !batch.announced) {
      batch.announced = true;
      await this.tellDone(batch);
    }
  }

  /** A batch's login: checked as a single change is at its start, except the master password asked at the batch's. */
  private async startInBatch(batch: Batch, cipherId: string): Promise<StartAnswer> {
    if ((await this.activeUnlockedUser()) !== batch.userId) {
      return { started: false, reason: "locked" };
    }
    const cipher = await this.cipherFor(batch.userId, cipherId);
    if (cipher == null || !mayChangePassword(cipher, await this.organizationsAllowing(batch.userId))) {
      return { started: false, reason: "notAllowed" };
    }
    return this.open(batch.userId, cipher, false, batch);
  }

  /** The batch's end: its page in front, and a notification with the totals, never a site or a name. */
  private async tellDone(batch: Batch) {
    const count = (result: BatchResult) =>
      String([...batch.outcomes.values()].filter((o) => o.result === result).length);
    try {
      if (batch.pageTabId != null) {
        await this.showTab(batch.pageTabId);
      }
      await this.notify(
        BATCH_NOTIFICATION,
        this.deps.t("keykeeperChangeSeveralTitle"),
        this.deps.t("keykeeperChangeSeveralNotifyDone", count("changed"), count("waiting")),
      );
    } catch (error) {
      this.deps.logError(error);
    }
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

  private forgetLists() {
    const had = this.walk != null;
    this.walk = null;
    this.results.clear();
    this.listsUser = null;
    if (this.batch != null) {
      this.batch.stopped = true;
      this.batch = null;
    }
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

  /** Whether a page is at the web vault of the account, by its origin exactly. */
  private async fromWebVault(userId: UserId, url: string): Promise<boolean> {
    let vault: string | null;
    try {
      vault = await this.webVaultOrigin(userId);
    } catch (error) {
      this.deps.logError(error);
      return false;
    }
    return vault != null && originOf(url) === vault;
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
    if (!this.alive(run)) {
      return;
    }
    if (cipher == null) {
      return this.stop(run, "gone");
    }
    if (!(await this.isSite(run, cipher, url))) {
      return this.stop(run, "elsewhere");
    }
  }

  /**
   * Starts a look at a change's tab now, or right after the one going on:
   * the given change's, or every change's. Each change looks at its own tab
   * on its own, so a batch's site waiting for the person never holds up the
   * next one.
   */
  private trigger(only?: Run) {
    for (const run of only != null ? [only] : this.allRuns()) {
      if (run.looking) {
        run.lookAgain = true;
        continue;
      }
      run.looking = true;
      void (async () => {
        try {
          do {
            run.lookAgain = false;
            await this.advance(run);
          } while (run.lookAgain && this.alive(run));
        } catch (error) {
          this.deps.logError(error);
        } finally {
          run.looking = false;
        }
      })();
    }
  }

  /** One look at a change's tab, and the next step if there is one. */
  private async advance(run: Run): Promise<void> {
    if (!this.alive(run) || run.phase === "busy") {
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
    if (!this.alive(run)) {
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
        if (!(await this.inSight(run, tab))) {
          return;
        }
        return this.find(run, tab, cipher);
      case "fill":
        if (!tab.active || !(await this.inSight(run, tab))) {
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

  /** A batch's tab is worked in only while its window is in sight: a minimized one waits. */
  private async inSight(run: Run, tab: chrome.tabs.Tab): Promise<boolean> {
    if (run.batch == null) {
      return true;
    }
    try {
      return await this.windowShown(tab.windowId);
    } catch (error) {
      this.deps.logError(error);
      return false;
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
    if (answer === undefined && inject && this.alive(run)) {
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
    if (answer == null || isMismatch(answer) || !this.alive(run)) {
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
    // A batch's site that says to stop, or shows a CAPTCHA after a press, is stopped for good.
    if (run.batch != null && (reading.stopSign != null || (reading.captcha && run.pressed))) {
      return this.block(run, reading.stopSign ?? "newCaptcha");
    }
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
    if (run.batch != null && (await this.helpInBatch(run, tab, cipher, reading))) {
      return;
    }
    if (reading.captcha) {
      return this.note(run, "captchaFirst");
    }
    if (reading.form === "signIn" || (run.batch != null && reading.reauth)) {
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
    if (!this.alive(run)) {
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
    if (!this.alive(run)) {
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
    if (!this.alive(run)) {
      return;
    }
    if (isMismatch(answer)) {
      // The page moved on before the fill: nothing was filled.
      return this.finish(run, "unsure");
    }
    if (answer == null) {
      // No answer: the press likely took the page away as it went. Watch what comes next.
      run.pressed = fill.submit;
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
      run.pressed = true;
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
      if (reading != null && !this.decisive(reading, run) && !reading.codeField) {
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
    if (reading == null || !this.alive(run)) {
      return;
    }
    return this.judge(run, reading);
  }

  private decisive(r: PageReading, run: Run): boolean {
    return (
      r.changedMessage ||
      r.recipeChanged ||
      r.recipeRefused ||
      ((r.errorMessage || r.invalidField) && r.form === "form") ||
      r.captcha ||
      r.codeField ||
      r.confirmMessage ||
      // A batch's next page that asks for something only the person has, or says to stop.
      (run.batch != null && (r.asks != null || r.stopSign != null))
    );
  }

  /**
   * A batch's change, before its form: what the page wants first. An
   * authenticator code it enters from the item's key; the item's password,
   * to sign in or where it's asked for again; or something only the person
   * has, which its note names. Answers whether it did something.
   */
  private async helpInBatch(
    run: Run,
    tab: chrome.tabs.Tab,
    cipher: CipherView,
    reading: PageReading,
  ): Promise<boolean> {
    if (reading.captcha) {
      // The person proves they're not a robot: never PassBundle.
      return false;
    }
    const url = tab.url!;
    if (reading.codeField) {
      if (reading.authenticatorCode && !run.codesEntered.has(url)) {
        const entered = await this.enterCode(run, cipher, url);
        if (entered != null) {
          if (!entered) {
            await this.note(run, "handoverButton");
          }
          return true;
        }
      }
      await this.note(run, this.codeNote(reading));
      return true;
    }
    if (
      (reading.form === "signIn" || reading.reauth) &&
      run.signIns < MAX_SIGN_INS &&
      !reading.errorMessage
    ) {
      run.signIns++;
      const answer = await this.ask<PressAnswer>(run, {
        command: PAGE_SIGN_IN,
        url,
        username: reading.form === "signIn" ? (cipher.login.username ?? "") : null,
        password: run.oldPassword,
      });
      if (answer != null && !isMismatch(answer) && answer.submitted) {
        run.pressed = true;
        return true;
      }
      return false;
    }
    if (reading.asks != null && reading.form === "none" && !reading.reauth) {
      await this.note(run, ASK_NOTES[reading.asks]);
      return true;
    }
    return false;
  }

  /**
   * A batch's change, after the press: an authenticator code the page asks
   * for, entered from the item's key once, or a hand-over that names what
   * the site wants. Answers whether it did something.
   */
  private async judgeInBatch(run: Run, r: PageReading): Promise<boolean> {
    if (r.codeField && r.authenticatorCode && !run.codesEntered.has(r.url)) {
      const cipher = await this.cipherFor(run.userId, run.cipherId);
      const entered = cipher == null ? null : await this.enterCode(run, cipher, r.url);
      if (entered === true) {
        // The site's answer comes on this page or the next.
        run.watchUntil = Math.max(run.watchUntil, this.now() + RESULT_MS);
        return true;
      }
      if (entered === false) {
        // The code is in; the person presses the button.
        run.phase = "handover";
        run.watchUntil = this.now() + HANDOVER_MS;
        await this.note(run, "handoverButton");
        return true;
      }
    }
    const handover: NoteKey | null = r.captcha
      ? "handoverCaptcha"
      : r.codeField
        ? this.codeNote(r)
        : r.asks != null
          ? ASK_NOTES[r.asks]
          : r.confirmMessage
            ? "handoverEmail"
            : null;
    if (handover == null) {
      return false;
    }
    if (run.phase !== "handover") {
      run.phase = "handover";
      run.watchUntil = this.now() + HANDOVER_MS;
    }
    await this.note(run, handover);
    return true;
  }

  /** A code field's hand-over: what the page says sends the code, or a code only the person has. */
  private codeNote(r: PageReading): NoteKey {
    if (r.authenticatorCode) {
      return "handoverAuthenticator";
    }
    return r.asks === "sms" || r.asks === "emailCode" ? ASK_NOTES[r.asks] : "handoverCode";
  }

  /**
   * Enters the login's current authenticator code in the page's code field,
   * once a page, on the item's own site in its tab, and presses its button.
   * True when it pressed, false when it filled but wasn't sure of the
   * button, null when it couldn't (no key, or no single code field).
   */
  private async enterCode(run: Run, cipher: CipherView, url: string): Promise<boolean | null> {
    run.codesEntered.add(url);
    let code: string | null = null;
    try {
      code = await this.totpCode(cipher);
    } catch (error) {
      this.deps.logError(error);
    }
    if (code == null || code === "" || !this.alive(run)) {
      return null;
    }
    const answer = await this.ask<PressAnswer>(run, { command: PAGE_CODE, url, code });
    if (answer == null || isMismatch(answer) || !answer.filled) {
      return null;
    }
    if (answer.submitted) {
      run.pressed = true;
    }
    return answer.submitted;
  }

  /**
   * A batch's site said to stop (too many attempts, a locked account,
   * suspicious activity), or showed a new CAPTCHA after a press: the change
   * stops for that site at once and the batch never tries it again. After
   * the save, the item keeps both passwords and asks.
   */
  private async block(run: Run, kind: Blocked) {
    run.blocked = kind;
    if (run.saved) {
      return this.finish(run, "unsure");
    }
    return this.stop(run, kind);
  }

  /** What the page says about the change. */
  private async judge(run: Run, r: PageReading) {
    if (r.recipeChanged || r.changedMessage) {
      return this.finish(run, "changed");
    }
    // A batch's site that says to stop, or shows a new CAPTCHA after the press, is stopped for good.
    if (run.batch != null && (r.stopSign != null || (r.captcha && run.pressed))) {
      return this.block(run, r.stopSign ?? "newCaptcha");
    }
    if (r.recipeRefused || ((r.errorMessage || r.invalidField) && r.form === "form")) {
      return this.finish(run, "refused");
    }
    if (run.batch != null && (await this.judgeInBatch(run, r))) {
      return;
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
    if (!this.alive(run)) {
      return;
    }
    const driven = this.run === run;
    this.drop(run);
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
    await this.ended(run, driven, true);
  }

  /**
   * Stops a change. Before the save, nothing was changed, and the note says
   * why. After it, the item keeps both passwords and asks.
   */
  private async stop(run: Run, reason: StopReason) {
    if (!this.alive(run)) {
      return;
    }
    if (run.saving) {
      // The save decides: the change stops right after it.
      run.stopRequested ??= reason;
      return;
    }
    const driven = this.run === run;
    // A tab the person closed, left for another site, or can't see while locked is left as it is.
    const leaveTab = reason === "elsewhere" || reason === "closed" || reason === "locked";
    if (run.saved) {
      if (leaveTab) {
        this.drop(run);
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
        await this.ended(run, driven, false);
        return;
      }
      return this.finish(run, "unsure");
    }
    this.drop(run);
    this.stopTicking();
    // A note on another site would tell it something: only the item's own site gets one.
    const quiet = reason === "elsewhere" || reason === "closed";
    await this.note(run, `stopped.${reason}`, false, "stopped", quiet);
    await this.ended(run, driven, !leaveTab);
  }

  /**
   * After a batch's change ends: its tab closes if the batch was driving it
   * (one the person was finishing stays open for them), and the batch goes
   * on to its next login.
   */
  private async ended(run: Run, driven: boolean, closeTab: boolean) {
    if (run.batch == null) {
      return;
    }
    // A site that said to stop stays open, for the person to see what it said.
    if (driven && closeTab && run.blocked == null) {
      try {
        await this.closeTab(run.tabId);
      } catch (error) {
        this.deps.logError(error);
      }
    }
    void this.nextInBatch();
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
    if (this.ticker != null && this.run == null && this.parked.size === 0) {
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
    }
    if (run.batch != null) {
      this.recordInBatch(run, note, result);
    }
    const next = this.nextLine(run, outcome);
    this.last = { cipherId: run.cipherId, tabId: run.tabId, running, note, text, result };
    if (next != null) {
      this.last.next = next;
    }
    return text;
  }

  /**
   * A batch's login on its report: how it went, and why for one skipped,
   * stopped by the site, or waiting for the person. A site that now waits
   * for the person is left to them, and the batch goes on.
   */
  private recordInBatch(run: Run, note: NoteKey, result: PasswordChangeStatus["result"]) {
    const batch = run.batch!;
    const outcome: BatchResult =
      run.blocked != null && result != null ? "blocked" : batchResultOf(note, result);
    const blockedNote: NoteKey | null = run.blocked == null ? null : `stopped.${run.blocked}`;
    const reason =
      outcome === "blocked" && blockedNote != null
        ? NOTE_MESSAGES[blockedNote]
        : outcome === "skipped"
          ? NOTE_MESSAGES[note]
          : outcome === "waiting"
            ? (WAITING_FOR[note] ?? null)
            : null;
    batch.outcomes.set(run.cipherId, { result: outcome, reason });
    if (outcome === "waiting" && this.run === run && result == null) {
      this.park(run);
    }
  }

  /**
   * Leaves a batch's site to the person: its change keeps watching its tab,
   * for up to an hour, and carries on when they finish; the batch tells them
   * and goes on to its next login.
   */
  private park(run: Run) {
    this.run = null;
    this.parked.set(run.tabId, run);
    const until = this.now() + PARKED_MS;
    run.findUntil = Math.max(run.findUntil, until);
    run.watchUntil = Math.max(run.watchUntil, until);
    void this.tellWaiting(run.batch!);
    void this.nextInBatch();
  }

  /** The browser notification for sites waiting for the person: how many, never which. */
  private async tellWaiting(batch: Batch) {
    const waiting = [...batch.outcomes.values()].filter((o) => o.result === "waiting").length;
    try {
      await this.notify(
        BATCH_NOTIFICATION,
        this.deps.t("keykeeperChangeSeveralTitle"),
        this.deps.t(
          "keykeeperChangeSeveralNotifyWaiting",
          String(waiting),
          this.deps.t("keykeeperProductName"),
        ),
      );
    } catch (error) {
      this.deps.logError(error);
    }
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
    running = this.alive(run),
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
