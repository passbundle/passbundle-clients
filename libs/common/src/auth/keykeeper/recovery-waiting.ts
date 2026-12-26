// Keykeeper: what's waiting to get into an account, what ended in the last 7
// days, canceling an open request, and the recovery notice carried on sign-in
// answers for 90 days after a finished recovery (DESIGN.md, "Notices and
// Cancel", "On every signed-in device", "Cancel", "After a Cancel, the fix
// for what it shows", "Release and Cancel", and "Deleting an account").

import { KEYKEEPER_DISK, KeyDefinition, UserKeyDefinition } from "@bitwarden/state";

import { ApiService } from "../../abstractions/api.service";
import { UserId } from "../../types/guid";

import { KeykeeperLocationSource } from "./new-device-check";
import {
  keykeeperNames,
  keykeeperOnlyOwnerDelete,
  keykeeperParseServerDate,
  keykeeperRecoveryWhen,
} from "./recovery-request";

export const KEYKEEPER_EMAIL_STOPPED_TEXT =
  "This server stopped sending email, so recovering a lost second step is off until it does. Your recovery code still works.";

/** An open request in `waiting` or `released`, as `GET /api/keykeeper/recovery/waiting` lists it. */
export type KeykeeperWaitingRecoveryRequest = {
  id: string;
  /** "code", "second-step", "pin-reset", "delete", "strict-off", or "passkey-only-off". */
  kind: string;
  /** "waiting" or "released". */
  stage: string;
  device: string | null;
  deviceType: number | null;
  /** Present when the waiting list includes the starting device's identifier. */
  deviceIdentifier: string | null;
  thisDevice: boolean;
  ipAddress: string | null;
  location: string | null;
  startedAt: string | null;
  endsAt: string | null;
  approved: boolean;
  endsTwoStep: boolean;
  organization: string | null;
  mayCancel: boolean;
  /** Of a delete: the organizations whose only owner this is, by name. They keep the account. */
  onlyOwnerOf?: string[];
};

/** Who or what canceled a request in `recent`. */
export type KeykeeperCanceledBy = {
  by: string;
  device: string | null;
};

/** An item in `recent`: what ended in the last 7 days that someone was told of. */
export type KeykeeperEndedRecoveryRequest = {
  id: string;
  kind: string;
  /** "finished", "canceled", "not-deleted", or "wrong-second-step". */
  what: string;
  at: string;
  device: string | null;
  deviceIdentifier: string | null;
  thisDevice: boolean;
  ipAddress: string | null;
  location: string | null;
  canceledBy: KeykeeperCanceledBy | null;
  afterRelease: boolean;
  /**
   * For a finished recovery: false once this device can't answer it with
   * "This wasn't me" any more, since the account's sessions ended after it
   * (every device was signed out then, its own too).
   */
  mayAnswer?: boolean;
};

/** Full answer from `GET /api/keykeeper/recovery/waiting`. */
export type KeykeeperWaitingRecoveryList = {
  data: KeykeeperWaitingRecoveryRequest[];
  /** Sorted by `at`, newest first. */
  recent: KeykeeperEndedRecoveryRequest[];
  notice: string | null;
  locationSource: KeykeeperLocationSource | null;
  serverDate: string | null;
};

/** Answer from `POST /api/keykeeper/recovery/requests/<id>/cancel`. */
export type KeykeeperCanceledRecovery = {
  canceled: boolean;
  id: string;
  kind: string;
  device: string | null;
  deviceIdentifier: string | null;
  afterRelease: boolean;
};

/**
 * Carried on sign-in answers (`KeykeeperRecovered`, PascalCase) for 90 days
 * after the account's latest finished recovery.
 */
export type KeykeeperRecovered = {
  id: string;
  kind: string;
  device: string | null;
  deviceIdentifier: string | null;
  at: string;
  /** As in `recent`: false once the account's sessions ended after it. */
  mayAnswer?: boolean;
};

export type KeykeeperRecoveryTranslateFn = (key: string, ...args: string[]) => string;

/** Formatted sentences and labels for one open request in `data`. */
export type KeykeeperWaitingRecoveryWords = {
  title: string;
  lead: string;
  device: string | null;
  whenEnds: string | null;
  endsTwoStep: string | null;
  policyNote: string | null;
  cancelLabel: string | null;
};

export type KeykeeperAfterCancelAction = "make-code" | "change-password" | "sign-out-device";

/** What the prompt shows after canceling an open request, or null when nothing more is needed. */
export type KeykeeperAfterCancelWords = {
  title: string;
  fixSentence: string | null;
  fixAction: KeykeeperAfterCancelAction | null;
  fixButtonLabel: string | null;
  deviceName: string;
  afterReleaseSentence: string | null;
  /** True when `afterRelease` is true: the key change checkbox starts ticked. */
  rotateKeyDefault: boolean;
};

/**
 * "not-me": "This wasn't me" for a recovery another device finished, from
 * this signed-in device (`POST /api/keykeeper/recovered/<id>/not-me`).
 */
export type KeykeeperEndedNoticeAction = "not-me" | "sign-in-history" | "make-code";

/** One-line words and optional action for an ended request (`recent`) or `KeykeeperRecovered`. */
export type KeykeeperEndedRecoveryWords = {
  sentence: string;
  action: KeykeeperEndedNoticeAction | null;
  actionLabel: string | null;
  /** Beside "This wasn't me": the link to the sign-in history, or null. */
  historyLabel: string | null;
};

/** The kinds a signed-in device may answer with "This wasn't me" once finished. */
const RECOVERY_KINDS = new Set(["code", "second-step", "helper", "pin-reset"]);

/**
 * "This wasn't me" for a finished recovery, with the sign-in history beside
 * it. Once the account's sessions ended after it (`mayAnswer` false), its
 * device was signed out then and the server won't answer it again, so
 * "This wasn't me" opens the sign-in history instead.
 */
function notMeWords(
  kind: string,
  sentence: string,
  t: KeykeeperRecoveryTranslateFn,
  mayAnswer = true,
): KeykeeperEndedRecoveryWords {
  if (!RECOVERY_KINDS.has(kind) || !mayAnswer) {
    return {
      sentence,
      action: "sign-in-history",
      actionLabel: t("keykeeperRecoveryThisWasntMe"),
      historyLabel: null,
    };
  }
  return {
    sentence,
    action: "not-me",
    actionLabel: t("keykeeperRecoveryThisWasntMe"),
    historyLabel: t("keykeeperSignInHistory"),
  };
}

/** Per-account state kept on this device across browser sessions and sign-outs. */
export type KeykeeperRecoveryNoticesDeviceState = {
  /** Requests in `data` dismissed on this device with "It's me" (or Close on a policy's). */
  dismissedRequests: string[];
  /** Requests in `data` the extension's background already raised an OS notification for. */
  notifiedRequests: string[];
  /** Ended items (`recent` and `KeykeeperRecovered`) already shown on this device. */
  seenEnded: string[];
  /** Recovery request ids started or finished on this device. */
  ownRequests: string[];
  /** Whether the server-stopped-sending-email notice was already shown on this device. */
  emailStoppedShown: boolean;
};

const EMPTY_DEVICE_STATE: KeykeeperRecoveryNoticesDeviceState = {
  dismissedRequests: [],
  notifiedRequests: [],
  seenEnded: [],
  ownRequests: [],
  emailStoppedShown: false,
};

const stringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry !== "")
    : [];

export const KEYKEEPER_RECOVERY_NOTICES_STATE =
  new UserKeyDefinition<KeykeeperRecoveryNoticesDeviceState>(
    KEYKEEPER_DISK,
    "recoveryNoticesState",
    {
      deserializer: (raw) => {
        if (raw == null || typeof raw !== "object") {
          return { ...EMPTY_DEVICE_STATE };
        }
        const r = raw as Record<string, unknown>;
        return {
          dismissedRequests: stringList(r.dismissedRequests),
          notifiedRequests: stringList(r.notifiedRequests),
          seenEnded: stringList(r.seenEnded),
          ownRequests: stringList(r.ownRequests),
          emailStoppedShown: r.emailStoppedShown === true,
        };
      },
      // Kept across sign-outs on this device so "It's me", `recent`, and
      // `KeykeeperRecovered` aren't asked or shown again after signing back in.
      clearOn: [],
    },
  );

/** The profile's `keykeeperEmailStopped` notice from the last sync, per account. */
export const KEYKEEPER_EMAIL_STOPPED = new UserKeyDefinition<string | null>(
  KEYKEEPER_DISK,
  "emailStoppedNotice",
  {
    deserializer: (value) => (typeof value === "string" && value.trim() !== "" ? value : null),
    clearOn: ["logout"],
  },
);

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const dateText = (value: unknown): string | null =>
  keykeeperParseServerDate(value) == null ? null : (value as string);

/**
 * `KeykeeperRecovered` from a sign-in answer (`{ Id, Kind, Device, DeviceIdentifier, At }`,
 * PascalCase), or null when absent or incomplete.
 */
export function keykeeperParseRecovered(raw: unknown): KeykeeperRecovered | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const id = text(r.Id ?? r.id);
  const kind = text(r.Kind ?? r.kind) ?? "code";
  const at = dateText(r.At ?? r.at);
  if (id == null || at == null) {
    return null;
  }
  return {
    id,
    kind,
    device: text(r.Device ?? r.device),
    deviceIdentifier: text(r.DeviceIdentifier ?? r.deviceIdentifier),
    at,
    mayAnswer: (r.MayAnswer ?? r.mayAnswer) !== false,
  };
}

/**
 * Pending `KeykeeperRecovered` from a sign-in until the vault opens (such as
 * after single sign-on, where the lock screen comes between sign-in and the
 * vault), keyed by account id.
 */
export const KEYKEEPER_PENDING_RECOVERED = new KeyDefinition<Record<string, KeykeeperRecovered>>(
  KEYKEEPER_DISK,
  "pendingRecovered",
  {
    deserializer: (raw) => {
      const out: Record<string, KeykeeperRecovered> = {};
      if (raw == null || typeof raw !== "object") {
        return out;
      }
      for (const [userId, item] of Object.entries(raw as Record<string, unknown>)) {
        const parsed = keykeeperParseRecovered(item);
        if (parsed != null) {
          out[userId] = parsed;
        }
      }
      return out;
    },
  },
);

/** Reads the profile's `KeykeeperEmailStopped` value (either the server's sentence or `true`). */
export function keykeeperEmailStoppedFrom(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") {
    return value;
  }
  if (value === true) {
    return KEYKEEPER_EMAIL_STOPPED_TEXT;
  }
  return null;
}

function parseCanceledBy(raw: unknown): KeykeeperCanceledBy | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const by = text(r.by);
  if (by == null) {
    return null;
  }
  return {
    by,
    device: text(r.device),
  };
}

function parseWaitingRequest(raw: unknown): KeykeeperWaitingRecoveryRequest | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const id = text(r.id);
  const kind = text(r.kind);
  if (id == null || kind == null) {
    return null;
  }
  return {
    id,
    kind,
    stage: text(r.stage) ?? "waiting",
    device: text(r.device),
    deviceType: typeof r.deviceType === "number" ? r.deviceType : null,
    deviceIdentifier: text(r.deviceIdentifier),
    thisDevice: r.thisDevice === true,
    ipAddress: text(r.ipAddress),
    location: text(r.location),
    startedAt: dateText(r.startedAt),
    endsAt: dateText(r.endsAt),
    approved: r.approved === true,
    endsTwoStep: r.endsTwoStep === true,
    organization: text(r.organization),
    mayCancel: r.mayCancel !== false,
    onlyOwnerOf: keykeeperNames(r.onlyOwnerOf),
  };
}

function parseEndedRequest(raw: unknown): KeykeeperEndedRecoveryRequest | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const id = text(r.id);
  const what = text(r.what);
  const at = dateText(r.at);
  if (id == null || what == null || at == null) {
    return null;
  }
  return {
    id,
    kind: text(r.kind) ?? "",
    what,
    at,
    device: text(r.device),
    deviceIdentifier: text(r.deviceIdentifier),
    thisDevice: r.thisDevice === true,
    ipAddress: text(r.ipAddress),
    location: text(r.location),
    canceledBy: parseCanceledBy(r.canceledBy),
    afterRelease: r.afterRelease === true,
    mayAnswer: r.mayAnswer !== false,
  };
}

/** Normalizes an answer from `GET /api/keykeeper/recovery/waiting`, sorting `recent` by `at` (newest first). */
export function keykeeperParseWaitingRecoveryList(raw: unknown): KeykeeperWaitingRecoveryList {
  const r = (raw != null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const data = (Array.isArray(r.data) ? r.data : [])
    .map(parseWaitingRequest)
    .filter((entry): entry is KeykeeperWaitingRecoveryRequest => entry != null);

  const recent = (Array.isArray(r.recent) ? r.recent : [])
    .map(parseEndedRequest)
    .filter((entry): entry is KeykeeperEndedRecoveryRequest => entry != null)
    .sort((a, b) => (keykeeperParseServerDate(b.at) ?? 0) - (keykeeperParseServerDate(a.at) ?? 0));

  const rawSource =
    r.locationSource != null && typeof r.locationSource === "object"
      ? (r.locationSource as Record<string, unknown>)
      : null;
  const sourceName = text(rawSource?.name);
  const locationSource: KeykeeperLocationSource | null =
    sourceName != null ? { name: sourceName, url: text(rawSource?.url) } : null;

  return {
    data,
    recent,
    notice: text(r.notice),
    locationSource,
    serverDate: dateText(r.serverDate),
  };
}

/**
 * Asks `GET /api/keykeeper/recovery/waiting` with the current session, or
 * with `userId`'s session where one is given (the extension's background
 * asks for every signed-in account).
 */
export async function keykeeperListWaitingRecoveries(
  api: Pick<ApiService, "send">,
  userId?: UserId,
): Promise<KeykeeperWaitingRecoveryList> {
  const response =
    userId != null
      ? await api.send("GET", "/keykeeper/recovery/waiting", null, userId, true)
      : await api.send("GET", "/keykeeper/recovery/waiting", null, true, true);
  return keykeeperParseWaitingRecoveryList(response);
}

/** Cancels an open request (`POST /api/keykeeper/recovery/requests/<id>/cancel`). */
export async function keykeeperCancelRecoveryRequest(
  api: Pick<ApiService, "send">,
  id: string,
): Promise<KeykeeperCanceledRecovery> {
  const response = (await api.send(
    "POST",
    `/keykeeper/recovery/requests/${encodeURIComponent(id)}/cancel`,
    null,
    true,
    true,
  )) as Record<string, unknown> | null;
  return {
    canceled: response?.canceled !== false,
    id: text(response?.id) ?? id,
    kind: text(response?.kind) ?? "",
    device: text(response?.device),
    deviceIdentifier: text(response?.deviceIdentifier),
    afterRelease: response?.afterRelease === true,
  };
}

/** Formats `<time> on <date>` for sentences with `"at $TIME$"`, such as `"10:45 AM on December 25"`. */
export function keykeeperFormatAtTime(
  serverDate: string | null | undefined,
  t: KeykeeperRecoveryTranslateFn,
  locale?: string,
  timeZone?: string,
): string {
  const when = keykeeperRecoveryWhen(serverDate, locale, timeZone);
  if (when == null) {
    return "";
  }
  return t("keykeeperRecoveryAtDateTime", when.time, when.date);
}

/**
 * Formats an open request in `data` for the prompt over the vault and for
 * Settings, Security, "Getting back in" ("Waiting now").
 */
export function keykeeperWaitingRecoveryWords(
  request: KeykeeperWaitingRecoveryRequest,
  t: KeykeeperRecoveryTranslateFn,
  locale?: string,
  timeZone?: string,
): KeykeeperWaitingRecoveryWords {
  const unknownDevice = t("keykeeperRecoveryUnknownDevice");
  const deviceOrUnknown = request.device ?? unknownDevice;
  const when = keykeeperRecoveryWhen(request.endsAt, locale, timeZone);
  const datePart = when?.date ?? "";
  const timePart = when?.time ?? "";

  let title = t("keykeeperRecoveryPromptTitle");
  let lead: string;

  switch (request.kind) {
    case "code":
      lead = t("keykeeperRecoveryPromptWithCode");
      break;
    case "second-step":
      lead = t("keykeeperRecoveryPromptSecondStep");
      break;
    case "pin-reset":
      lead = t("keykeeperRecoveryPromptPinReset", deviceOrUnknown);
      break;
    case "strict-off":
      title = t("keykeeperRecoveryPromptStrictOffTitle");
      lead = request.mayCancel
        ? t("keykeeperRecoveryPromptStrictOff", datePart, timePart)
        : t("keykeeperGettingBackInStrictTurningOff", datePart, timePart);
      break;
    case "passkey-only-off":
      title = t("keykeeperRecoveryPromptPasskeyOnlyOffTitle");
      lead = request.mayCancel
        ? t("keykeeperRecoveryPromptPasskeyOnlyOff", datePart, timePart)
        : t("keykeeperGettingBackInPasskeyOnlyTurningOff", datePart, timePart);
      break;
    case "delete":
      title = t("keykeeperRecoveryPromptDeleteTitle");
      lead = request.onlyOwnerOf?.length
        ? keykeeperOnlyOwnerDelete(request.onlyOwnerOf, when, t, locale)
        : t("keykeeperRecoveryPromptDelete", datePart, timePart);
      break;
    default:
      lead = t("keykeeperRecoveryPromptGeneric");
      break;
  }

  const device =
    request.device != null
      ? request.device
      : request.kind === "delete" || !request.mayCancel
        ? null
        : unknownDevice;

  let whenEnds: string | null = null;
  if (request.stage === "released") {
    whenEnds = t("keykeeperRecoveryReleasedNote");
  } else if (
    when != null &&
    request.kind !== "delete" &&
    request.kind !== "strict-off" &&
    request.kind !== "passkey-only-off"
  ) {
    whenEnds = t("keykeeperRecoveryOpensOn", when.date, when.time);
  }

  return {
    title,
    lead,
    device,
    whenEnds,
    endsTwoStep: request.endsTwoStep ? t("keykeeperRecoveryEndsTwoStep") : null,
    policyNote: !request.mayCancel ? t("keykeeperGettingBackInPolicyCannotCancel") : null,
    cancelLabel: !request.mayCancel
      ? null
      : request.kind === "delete"
        ? t("keykeeperRecoveryKeepMyAccount")
        : t("keykeeperRecoveryCancelIt"),
  };
}

/**
 * Formats what the prompt offers right after canceling a request, by its kind
 * and whether it was canceled after release. Null when nothing more is shown
 * (such as a canceled `strict-off` before release).
 */
export function keykeeperAfterCancelWords(
  canceled: { kind: string; device: string | null; afterRelease: boolean },
  t: KeykeeperRecoveryTranslateFn,
): KeykeeperAfterCancelWords | null {
  const deviceName = canceled.device ?? t("keykeeperRecoveryUnknownDevice");
  let fixSentence: string | null = null;
  let fixAction: KeykeeperAfterCancelAction | null = null;
  let fixButtonLabel: string | null = null;

  switch (canceled.kind) {
    case "code":
      fixSentence = t("keykeeperRecoveryAfterCancelCode");
      fixAction = "make-code";
      fixButtonLabel = t("keykeeperGettingBackInMakeNewCode");
      break;
    case "second-step":
      fixSentence = t("keykeeperRecoveryAfterCancelSecondStep");
      fixAction = "change-password";
      fixButtonLabel = t("keykeeperRecoveryAfterCancelChangeMasterPassword");
      break;
    case "pin-reset":
      fixSentence = t("keykeeperRecoveryAfterCancelPinReset", deviceName);
      fixAction = "sign-out-device";
      fixButtonLabel = t("keykeeperRecoveryAfterCancelSignOutDevice", deviceName);
      break;
    case "delete":
      // Only the mailbox could start it: what to fix is the email's own
      // account, which nothing here can do.
      fixSentence = t("keykeeperRecoveryAfterCancelDelete");
      break;
    default:
      break;
  }

  const afterReleaseSentence = canceled.afterRelease
    ? t("keykeeperRecoveryAfterCancelAfterRelease")
    : null;

  if (fixSentence == null && afterReleaseSentence == null) {
    return null;
  }

  return {
    title: t("keykeeperRecoveryAfterCancelTitle"),
    fixSentence,
    fixAction,
    fixButtonLabel,
    deviceName,
    afterReleaseSentence,
    rotateKeyDefault: canceled.afterRelease,
  };
}

/** Formats `<by whom>` for a canceled request in `recent`. */
export function keykeeperCanceledByWords(
  canceledBy: KeykeeperCanceledBy | null,
  t: KeykeeperRecoveryTranslateFn,
): string {
  if (canceledBy == null) {
    return "";
  }
  switch (canceledBy.by) {
    case "device":
      return canceledBy.device != null
        ? t("keykeeperRecoveryCanceledByDevice", canceledBy.device)
        : t("keykeeperRecoveryCanceledByADevice");
    case "email":
      return t("keykeeperRecoveryCanceledByEmail");
    case "sign-out":
      return t("keykeeperRecoveryCanceledBySignOut");
    case "key-change":
      return t("keykeeperRecoveryCanceledByKeyChange");
    case "password-change":
      return t("keykeeperRecoveryCanceledByPasswordChange");
    case "email-change":
      return t("keykeeperRecoveryCanceledByEmailChange");
    case "not-me":
      return t("keykeeperRecoveryCanceledByNotMe");
    case "no-email":
      return t("keykeeperRecoveryCanceledByNoEmail");
    case "policy":
      return t("keykeeperRecoveryCanceledByPolicy");
    case "two-step-reset":
      return t("keykeeperRecoveryCanceledByTwoStepReset");
    default:
      return "";
  }
}

/**
 * Formats an item in `recent` for the one-line vault notice and for Settings,
 * Security, "Getting back in" ("Ended in the last 7 days").
 */
export function keykeeperEndedRecoveryWords(
  item: KeykeeperEndedRecoveryRequest,
  t: KeykeeperRecoveryTranslateFn,
  locale?: string,
  timeZone?: string,
): KeykeeperEndedRecoveryWords | null {
  const device = item.device ?? t("keykeeperRecoveryUnknownDevice");
  const atTime = keykeeperFormatAtTime(item.at, t, locale, timeZone);

  switch (item.what) {
    case "canceled": {
      const byWhom = keykeeperCanceledByWords(item.canceledBy, t);
      const sentence =
        item.kind === "delete" && item.device == null
          ? t("keykeeperRecoveryRecentDeleteCanceled", byWhom)
          : t("keykeeperRecoveryRecentCanceled", device, byWhom);
      return { sentence, action: null, actionLabel: null, historyLabel: null };
    }
    case "finished":
      return notMeWords(
        item.kind,
        t("keykeeperRecoveryRecentFinished", device, atTime),
        t,
        item.mayAnswer !== false,
      );
    case "wrong-second-step":
      return {
        sentence: t("keykeeperRecoveryRecentWrongSecondStep", device, atTime),
        action: "make-code",
        actionLabel: t("keykeeperGettingBackInMakeNewCode"),
        historyLabel: null,
      };
    case "not-deleted":
      return {
        sentence: t("keykeeperRecoveryRecentNotDeleted"),
        action: null,
        actionLabel: null,
        historyLabel: null,
      };
    default:
      return null;
  }
}

/** Formats `KeykeeperRecovered` after a sign-in ("Your account was recovered on <Device> at <At>."). */
export function keykeeperRecoveredSignInWords(
  recovered: KeykeeperRecovered,
  t: KeykeeperRecoveryTranslateFn,
  locale?: string,
  timeZone?: string,
): KeykeeperEndedRecoveryWords {
  const device = recovered.device ?? t("keykeeperRecoveryUnknownDevice");
  const atTime = keykeeperFormatAtTime(recovered.at, t, locale, timeZone);
  return notMeWords(
    recovered.kind,
    t("keykeeperRecoveryRecentFinished", device, atTime),
    t,
    recovered.mayAnswer !== false,
  );
}

/**
 * In-memory handoff of `KeykeeperRecovered` from a sign-in until the vault
 * opens in the same session, alongside `KEYKEEPER_PENDING_RECOVERED` on disk.
 */
const rememberedRecovered = new Map<UserId, KeykeeperRecovered>();
const ownFinishedRecoveries = new Map<UserId, Set<string>>();

export function keykeeperRememberRecovered(userId: UserId, recovered: KeykeeperRecovered): void {
  rememberedRecovered.set(userId, recovered);
}

export function keykeeperTakeRecovered(userId: UserId): KeykeeperRecovered | null {
  const found = rememberedRecovered.get(userId) ?? null;
  rememberedRecovered.delete(userId);
  return found;
}

export function keykeeperRememberOwnRecovery(userId: UserId, requestId: string): void {
  let set = ownFinishedRecoveries.get(userId);
  if (set == null) {
    set = new Set<string>();
    ownFinishedRecoveries.set(userId, set);
  }
  set.add(requestId);
}

export function keykeeperTakeOwnRecoveries(userId: UserId): string[] {
  const set = ownFinishedRecoveries.get(userId);
  if (set == null || set.size === 0) {
    return [];
  }
  const ids = [...set];
  ownFinishedRecoveries.delete(userId);
  return ids;
}

export function keykeeperClearRememberedRecovered(): void {
  rememberedRecovered.clear();
  ownFinishedRecoveries.clear();
}
