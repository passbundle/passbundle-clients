// Keykeeper: the web vault hands a login to the browser extension for an
// assisted password change (DESIGN.md, "Assisted password change", "From the
// web vault, a list at a time"). The web vault posts page messages, which the
// extension's page script passes to its background; the background starts
// nothing, and only opens its own page for the person to start it there.
// These are the messages both sides share, and the readers that take only
// clean data from them: item ids, a list's name, and states. Never a name, a
// password, or anything else from an item.

/** The web vault hands a login, with its list, to the extension. */
export const HAND_OFF = "keykeeper.passwordChangeHandOff";
/** The extension's answer to a hand-off, with the same request id. */
export const HAND_OFF_ANSWER = "keykeeper.passwordChangeHandOffAnswer";
/** The web vault asks how the logins it handed over went. */
export const RESULTS = "keykeeper.passwordChangeResults";
/** The extension's answer: each login's state, by id. */
export const RESULTS_ANSWER = "keykeeper.passwordChangeResultsAnswer";

/** The web vault hands a login to the extension for "Check sign-in" (DESIGN.md, "Check sign-in"). */
export const SIGN_IN_CHECK_HAND_OFF = "keykeeper.signInCheckHandOff";
/** The extension's answer, as for a password change's hand-off. */
export const SIGN_IN_CHECK_HAND_OFF_ANSWER = "keykeeper.signInCheckHandOffAnswer";

/** The lists a login can come from. */
export const HAND_OFF_LISTS = ["offboarding", "weak", "reused", "exposed"] as const;
export type HandOffList = (typeof HAND_OFF_LISTS)[number];

/** Why the extension didn't take it: the web vault says each in words. */
export const HAND_OFF_REFUSALS = ["locked", "otherAccount", "notAllowed", "running"] as const;
export type HandOffRefusal = (typeof HAND_OFF_REFUSALS)[number];

export type HandOffAnswer = { handedOver: true } | { handedOver: false; reason: HandOffRefusal };

/**
 * How a login's change went in this browser: running, handed over to the
 * person, changed, refused by the site, can't tell, stopped with nothing
 * changed, or skipped on the list.
 */
export const WALK_RESULTS = [
  "running",
  "handover",
  "changed",
  "refused",
  "unsure",
  "stopped",
  "skipped",
] as const;
export type WalkResult = (typeof WALK_RESULTS)[number];

/** Each result's words, as the web vault's lists and the extension's list page show it (messages' keys). */
export const WALK_RESULT_WORDS: Readonly<Record<WalkResult, string>> = {
  running: "keykeeperChangeResultRunning",
  handover: "keykeeperChangeResultHandover",
  changed: "keykeeperChangeResultChanged",
  refused: "keykeeperChangeResultRefused",
  unsure: "keykeeperChangeResultUnsure",
  stopped: "keykeeperChangeResultStopped",
  skipped: "keykeeperChangeResultSkipped",
};

/** Each result's badge. */
export const WALK_RESULT_TONES: Readonly<
  Record<WalkResult, "primary" | "success" | "danger" | "warning" | "subtle">
> = {
  running: "primary",
  handover: "warning",
  changed: "success",
  refused: "danger",
  unsure: "warning",
  stopped: "subtle",
  skipped: "subtle",
};

/** The most logins a list hands over. */
export const MAX_LIST = 5000;

export type HandOffRequest = {
  requestId: string;
  cipherId: string;
  list: HandOffList;
  /** The list's logins, in the order it shows them. */
  ids: string[];
};

export type ResultsRequest = { requestId: string; ids: string[] };

const ID = /^[0-9A-Za-z-]{1,64}$/;
const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

/** A request id: random, made by the web vault, echoed back with the answer. */
export const isRequestId = isId;

function readIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_LIST || !value.every(isId)) {
    return null;
  }
  return [...new Set(value as string[])];
}

/** A hand-off, or null when it isn't one made of clean data. */
export function readHandOffRequest(data: unknown): HandOffRequest | null {
  const d = data as Record<string, unknown> | null;
  if (d == null || typeof d !== "object") {
    return null;
  }
  const ids = readIds(d.ids);
  if (
    !isId(d.requestId) ||
    !isId(d.cipherId) ||
    typeof d.list !== "string" ||
    !(HAND_OFF_LISTS as readonly string[]).includes(d.list) ||
    ids == null
  ) {
    return null;
  }
  return { requestId: d.requestId, cipherId: d.cipherId, list: d.list as HandOffList, ids };
}

/** A hand-off for "Check sign-in": a request id and the login's id, and nothing else. */
export function readSignInCheckHandOff(data: unknown): { requestId: string; cipherId: string } | null {
  const d = data as Record<string, unknown> | null;
  if (d == null || typeof d !== "object" || !isId(d.requestId) || !isId(d.cipherId)) {
    return null;
  }
  return { requestId: d.requestId, cipherId: d.cipherId };
}

/** A question about results, or null when it isn't one made of clean data. */
export function readResultsRequest(data: unknown): ResultsRequest | null {
  const d = data as Record<string, unknown> | null;
  if (d == null || typeof d !== "object") {
    return null;
  }
  const ids = readIds(d.ids);
  return isId(d.requestId) && ids != null ? { requestId: d.requestId, ids } : null;
}

/** The extension's answer to a hand-off, or null when it isn't one. */
export function readHandOffAnswer(data: unknown): HandOffAnswer | null {
  const d = data as Record<string, unknown> | null;
  if (d == null || typeof d !== "object") {
    return null;
  }
  if (d.handedOver === true) {
    return { handedOver: true };
  }
  if (
    d.handedOver === false &&
    typeof d.reason === "string" &&
    (HAND_OFF_REFUSALS as readonly string[]).includes(d.reason)
  ) {
    return { handedOver: false, reason: d.reason as HandOffRefusal };
  }
  return null;
}

/** The extension's answer about results: each login's state, by id. Anything else is left out. */
export function readResults(data: unknown): Map<string, WalkResult> {
  const results = new Map<string, WalkResult>();
  const raw = (data as { results?: unknown } | null)?.results;
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return results;
  }
  for (const [id, state] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_LIST)) {
    if (
      isId(id) &&
      typeof state === "string" &&
      (WALK_RESULTS as readonly string[]).includes(state)
    ) {
      results.set(id, state as WalkResult);
    }
  }
  return results;
}
