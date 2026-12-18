// Keykeeper: the messages of an assisted password change (DESIGN.md,
// "Assisted password change"), in a file of their own so the popup and the
// content script don't load the background's code to send them.

import type { PasswordChangeRecipe } from "@bitwarden/common/tools/keykeeper/password-change-recipes";
import type { FieldPasswordRules } from "@bitwarden/common/tools/keykeeper/password-rules";
import type {
  HandOffList,
  WalkResult,
} from "@bitwarden/common/vault/keykeeper/password-change-hand-off";

/**
 * An extension page asks the background to start a change: the item's id,
 * whether it asked for the master password, and whether it's the list page
 * starting the login it offers (`walk`).
 */
export const PASSWORD_CHANGE_START = "keykeeperPasswordChangeStart";
/** An extension page asks whether a change for an item is running in this browser. */
export const PASSWORD_CHANGE_STATUS = "keykeeperPasswordChangeStatus";

/** The page script passes the web vault's hand-off of a login, with its list, to the background. */
export const PASSWORD_CHANGE_HAND_OFF = "keykeeperPasswordChangeHandOff";
/** The page script passes the web vault's question about how its logins went to the background. */
export const PASSWORD_CHANGE_RESULTS = "keykeeperPasswordChangeResults";
/** The list page asks the background for the list it's working through. */
export const PASSWORD_CHANGE_WALK = "keykeeperPasswordChangeWalk";
/** The list page skips the login it offers. */
export const PASSWORD_CHANGE_WALK_SKIP = "keykeeperPasswordChangeWalkSkip";
/** The list page is done with the list. */
export const PASSWORD_CHANGE_WALK_END = "keykeeperPasswordChangeWalkEnd";
/** The list page, as the toolbar button and its own window open it. */
export const PASSWORD_CHANGE_WALK_PAGE = "popup/index.html#/password-change-walk";

/**
 * "Change several" starts a batch: the logins picked, and whether the page
 * asked for the master password right then (DESIGN.md, "Change several").
 */
export const PASSWORD_CHANGE_BATCH_START = "keykeeperPasswordChangeBatchStart";
/** The batch's page asks how the batch is going. */
export const PASSWORD_CHANGE_BATCH = "keykeeperPasswordChangeBatch";
/** The batch's page stops the batch. */
export const PASSWORD_CHANGE_BATCH_STOP = "keykeeperPasswordChangeBatchStop";
/** The batch's page, as Settings opens it, and as the batch's window shows it in its first tab. */
export const PASSWORD_CHANGE_BATCH_PAGE = "popup/index.html#/password-change-several";
/** The most logins a batch changes. */
export const BATCH_MAX = 50;

/** Why a batch didn't start, for the page to say. */
export type BatchRefusal =
  | "notAllowed"
  | "verify"
  | "noMasterPassword"
  | "tooMany"
  | "running"
  | "locked"
  | "window";

export type BatchAnswer = { started: true } | { started: false; reason: BatchRefusal };

/**
 * How a batch's login went: still running, waiting for the person, or how it
 * ended (changed, refused by the site, can't tell, skipped, or stopped
 * because the site said to: too many attempts, a locked account, suspicious
 * activity, a new CAPTCHA after a press).
 */
export type BatchResult =
  | "running"
  | "waiting"
  | "changed"
  | "refused"
  | "unsure"
  | "skipped"
  | "blocked";

/** A batch, as its page shows it. */
export type BatchState = {
  /**
   * Every login on it, in order, with how it went and why, as a message's
   * key: for one skipped or stopped by its site, the reason; for one waiting
   * for the person, what they have to do there, to group them by.
   */
  rows: { cipherId: string; result: BatchResult | null; reason: string | null }[];
  /** Every login was started (or skipped), and none is changing on its own any more. */
  done: boolean;
  /** Stopped by closing its window, Stop, or locking. */
  stopped: boolean;
};

/** A list from the web vault, as the list page shows it. */
export type WalkState = {
  list: HandOffList;
  /** Every login on it, in the web vault's order, with how each went in this browser. */
  rows: { cipherId: string; result: WalkResult | null }[];
  /** The login it offers now, or null at the end of the list. */
  next: string | null;
  /** A change running in this browser: its login, what it says, and whether it's handed over to the person. */
  running: { cipherId: string; text: string; handedOver: boolean } | null;
};

/** The background asks the content script in the tab's page: what's on the page? */
export const PAGE_READ = "keykeeperPasswordChangeRead";
/** The background asks the content script to press a recipe's next step. */
export const PAGE_STEP = "keykeeperPasswordChangeStep";
/** The background asks the content script to fill the form, and to press its button when `submit`. */
export const PAGE_FILL = "keykeeperPasswordChangeFill";
/** The background asks the content script to watch the page for a result. */
export const PAGE_WATCH = "keykeeperPasswordChangeWatch";
/** The background asks the content script to show a note on the page, or (no text) take it away. */
export const PAGE_NOTE = "keykeeperPasswordChangeNote";
/**
 * A batch's change: the background asks the content script to sign in, or
 * to give the current password asked for again, with the item's own
 * username and password, and to press the form's button.
 */
export const PAGE_SIGN_IN = "keykeeperPasswordChangeSignIn";
/** A batch's change: the background asks the content script to enter an authenticator code and press its button. */
export const PAGE_CODE = "keykeeperPasswordChangeCode";

/** The content script's file, as the build names it. */
export const PASSWORD_CHANGE_SCRIPT = "content/keykeeper-password-change.js";

/** Why the background couldn't start a change, for the popup to say. */
export type StartRefusal = "running" | "notAllowed" | "noWebsite" | "locked" | "reprompt";

export type StartAnswer = { started: true } | { started: false; reason: StartRefusal };

/** What the content script read on the page. */
export type PageReading = {
  /** The page's address: the background acts only if it's the one it checked. */
  url: string;
  /** The change-password form, as generic mode or the recipe found it. */
  form: "form" | "noCurrent" | "ambiguous" | "signIn" | "none";
  /** A one-time code field: in the form when there is one, otherwise anywhere on the page. */
  codeField: boolean;
  captcha: boolean;
  /** The page asks the person to check email or a phone. */
  confirmMessage: boolean;
  /** A message that the password changed, new since the fill on this page (any, on a page that came after). */
  changedMessage: boolean;
  /** An error near the form, new since the fill (any, on a page that came after). */
  errorMessage: boolean;
  /** One of the form's fields is marked invalid, or the browser's own validation turns it down. */
  invalidField: boolean;
  /** The recipe's sign that it worked, or that it was refused. */
  recipeChanged: boolean;
  recipeRefused: boolean;
  /** The form's new and confirm fields' own rules. */
  rules: FieldPasswordRules[];
  /** Whether the form has a button that clearly submits it. */
  submitButton: boolean;
  /** Whether the recipe's next step is on the page. */
  stepReady: boolean;
  /** Whether this is the page that was filled, rather than one that came after. */
  filledHere: boolean;
  /** What the page asks the person for besides a password, when its words say: a code by text or email, and so on. */
  asks: PersonAsk | null;
  /** A code field the page says takes an authenticator app's code, and nothing else. */
  authenticatorCode: boolean;
  /** The page asks for the current password again: one password field, not a new one, without a username. */
  reauth: boolean;
  /** The site's sign to stop: too many attempts, a locked account, suspicious activity. */
  stopSign: StopSign | null;
  /** Something to sign out with is shown: the sign that someone is signed in. */
  signOut: boolean;
};

/** What the page wants from the person besides a password, as it says it. */
export type PersonAsk =
  | "sms"
  | "emailCode"
  | "push"
  | "securityKey"
  | "passkey"
  | "emailLink"
  | "device";

/** A site's sign to stop at once and never try again. */
export type StopSign = "tooMany" | "accountLocked" | "suspicious";

export type ReadRequest = {
  command: typeof PAGE_READ;
  url: string;
  recipe: PasswordChangeRecipe | null;
  step: number;
};

export type StepRequest = {
  command: typeof PAGE_STEP;
  url: string;
  recipe: PasswordChangeRecipe | null;
  step: number;
};

export type FillRequest = {
  command: typeof PAGE_FILL;
  url: string;
  current: string;
  next: string;
  submit: boolean;
  recipe: PasswordChangeRecipe | null;
};

export type FillAnswer = {
  url: string;
  /** Every field took its value and kept it. */
  filled: boolean;
  /** The form's own rules turned the values down (a pattern, a length). */
  invalid: boolean;
  /** Something else in the form must be filled first (a required field, a box to tick). */
  restInvalid: boolean;
  /** The button was pressed. */
  submitted: boolean;
};

export type WatchRequest = {
  command: typeof PAGE_WATCH;
  url: string;
  ms: number;
  recipe: PasswordChangeRecipe | null;
};

export type SignInRequest = {
  command: typeof PAGE_SIGN_IN;
  url: string;
  /** The item's username, for a sign-in form; null where only the password is asked for. */
  username: string | null;
  password: string;
  /** Press the form's button once filled. False leaves that to the person (a CAPTCHA first, say). */
  submit?: boolean;
};

export type CodeRequest = { command: typeof PAGE_CODE; url: string; code: string };

/** Whether the fields took the values, and whether the form's button was pressed. */
export type PressAnswer = { url: string; filled: boolean; submitted: boolean };

export type NoteRequest = {
  command: typeof PAGE_NOTE;
  title: string;
  text: string | null;
  /** A list's next step, on a line of its own: how many are left, never a name. */
  next?: string | null;
};

/** The page's answer to a request for another address: it moved on. */
export type Mismatch = { url: string; mismatch: true };
