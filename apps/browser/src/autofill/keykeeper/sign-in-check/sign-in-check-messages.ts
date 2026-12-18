// Keykeeper: the messages of "Check sign-in" (DESIGN.md, "Assisted password
// change", "Check sign-in"), in a file of their own so the popup and the page
// script don't load the background's code to send them.

/** An extension page asks the background to check a login's sign-in: its id, and whether it asked for the master password. */
export const SIGN_IN_CHECK_START = "keykeeperSignInCheckStart";
/** An extension page asks how a login's check is going in this browser. */
export const SIGN_IN_CHECK_STATUS = "keykeeperSignInCheckStatus";
/** The page script passes the web vault's hand-off of a login to check to the background. */
export const SIGN_IN_CHECK_HAND_OFF_BG = "keykeeperSignInCheckHandOff";
/** The extension's own page for a login the web vault handed over. */
export const SIGN_IN_CHECK_PAGE = "popup/index.html#/sign-in-check";

/** Why a check didn't start, for the page to say. */
export type CheckRefusal =
  | "running"
  | "notAllowed"
  | "noWebsite"
  | "locked"
  | "reprompt"
  | "recent"
  | "failedUnchanged";

export type CheckAnswer = { started: true } | { started: false; reason: CheckRefusal };

/** How a check is going, or how it ended. */
export type CheckStatus = {
  cipherId: string;
  running: boolean;
  text: string;
  result?: "works" | "failed" | "unsure" | "stopped";
};
