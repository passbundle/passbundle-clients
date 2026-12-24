// Keykeeper: the account's devices signed in now, signing one of them out,
// and the sign-in history (DESIGN.md, "Sign-in history and 'This wasn't me'",
// in the meta repo). The server lists every device that has a session,
// however long ago it signed in, by the identifier the Devices page knows it
// by, and each sign-in of the last 90 days, newest first, with how it was
// made and the place worked out from the server's own location database.

import { ApiService } from "../../abstractions/api.service";

import { KeykeeperLocationSource } from "./new-device-check";
import { keykeeperParseServerDate, keykeeperRecoveryWhen } from "./recovery-request";
import { KeykeeperRecoveryTranslateFn } from "./recovery-waiting";

/** A device with a session now, in `signedIn` of `GET /api/keykeeper/sign-ins`. */
export type KeykeeperSignedInDevice = {
  deviceIdentifier: string;
  /** The server's words for it ("Web vault in Firefox"). */
  device: string | null;
  deviceType: number | null;
  /** When its session's sign-in was made. */
  signedIn: string | null;
  lastUsed: string | null;
  thisDevice: boolean;
  canSignOut: boolean;
};

/** A sign-in, in `data` of `GET /api/keykeeper/sign-ins`. */
export type KeykeeperSignIn = {
  id: string;
  date: string;
  device: string | null;
  deviceType: number | null;
  deviceIdentifier: string | null;
  thisDevice: boolean;
  /** That device is signed in now. */
  canSignOut: boolean;
  /** "password", "sso", "device", "api-key", or "recovery". */
  how: string | null;
  ipAddress: string | null;
  location: string | null;
};

/** The whole answer of `GET /api/keykeeper/sign-ins`. */
export type KeykeeperSignInHistory = {
  signedIn: KeykeeperSignedInDevice[];
  /** Newest first. */
  data: KeykeeperSignIn[];
  /** How long sign-ins are kept, in days. */
  keptDays: number | null;
  locationSource: KeykeeperLocationSource | null;
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const dateText = (value: unknown): string | null =>
  keykeeperParseServerDate(value) == null ? null : (value as string);

/** The credit for the server's location database, or null where it gives none. */
export function keykeeperParseLocationSource(raw: unknown): KeykeeperLocationSource | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const name = text(r.name);
  return name == null ? null : { name, url: text(r.url) };
}

function parseSignedInDevice(raw: unknown): KeykeeperSignedInDevice | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const deviceIdentifier = text(r.deviceIdentifier);
  if (deviceIdentifier == null) {
    return null;
  }
  return {
    deviceIdentifier,
    device: text(r.device),
    deviceType: typeof r.deviceType === "number" ? r.deviceType : null,
    signedIn: dateText(r.signedIn),
    lastUsed: dateText(r.lastUsed),
    thisDevice: r.thisDevice === true,
    canSignOut: r.canSignOut === true,
  };
}

function parseSignIn(raw: unknown): KeykeeperSignIn | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const id = text(r.id);
  const date = dateText(r.date);
  if (id == null || date == null) {
    return null;
  }
  const deviceIdentifier = text(r.deviceIdentifier);
  return {
    id,
    date,
    device: text(r.device),
    deviceType: typeof r.deviceType === "number" ? r.deviceType : null,
    deviceIdentifier,
    thisDevice: r.thisDevice === true,
    // Signing out needs the device's identifier.
    canSignOut: r.canSignOut === true && deviceIdentifier != null,
    how: text(r.how),
    ipAddress: text(r.ipAddress),
    location: text(r.location),
  };
}

/** An answer of `GET /api/keykeeper/sign-ins`, read strictly; sign-ins newest first. */
export function keykeeperParseSignInHistory(raw: unknown): KeykeeperSignInHistory {
  const r = (raw != null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const signedIn = (Array.isArray(r.signedIn) ? r.signedIn : [])
    .map(parseSignedInDevice)
    .filter((device): device is KeykeeperSignedInDevice => device != null);
  const data = (Array.isArray(r.data) ? r.data : [])
    .map(parseSignIn)
    .filter((signIn): signIn is KeykeeperSignIn => signIn != null)
    .sort(
      (a, b) => (keykeeperParseServerDate(b.date) ?? 0) - (keykeeperParseServerDate(a.date) ?? 0),
    );
  const keptDays =
    typeof r.keptDays === "number" && Number.isInteger(r.keptDays) && r.keptDays > 0
      ? r.keptDays
      : null;
  return {
    signedIn,
    data,
    keptDays,
    locationSource: keykeeperParseLocationSource(r.locationSource),
  };
}

/** The account's devices signed in now and its sign-ins, with the current session. */
export async function keykeeperSignInHistory(
  api: Pick<ApiService, "send">,
): Promise<KeykeeperSignInHistory> {
  const r = await api.send("GET", "/keykeeper/sign-ins", null, true, true);
  return keykeeperParseSignInHistory(r);
}

/** The identifiers of the account's devices that are signed in now. */
export async function keykeeperSignedInDevices(api: ApiService): Promise<Set<string>> {
  const r = await api.send("GET", "/keykeeper/sign-ins", null, true, true);
  const listed: unknown[] = Array.isArray(r?.signedIn) ? r.signedIn : [];
  const ids = listed
    .map((d: any) => d?.deviceIdentifier)
    .filter((id): id is string => typeof id === "string" && id !== "");
  return new Set(ids);
}

/**
 * Signs one of the account's devices out: its session ends, with whatever it
 * let in, and what it started to get back into the account is canceled.
 */
export async function keykeeperSignOutDevice(api: ApiService, identifier: string): Promise<void> {
  const path = `/keykeeper/sign-ins/${encodeURIComponent(identifier)}/sign-out`;
  await api.send("POST", path, null, true, true);
}

/** How a sign-in was made, as a row says it, by the server's `how`. */
const HOW_WORDS: Record<string, string> = {
  password: "keykeeperSignInHowPassword",
  sso: "keykeeperSignInHowSso",
  device: "keykeeperSignInHowDevice",
  "api-key": "keykeeperSignInHowApiKey",
  recovery: "keykeeperSignInHowRecovery",
};

/** "with your master password", or null for a `how` this device doesn't know. */
export function keykeeperSignInHowWords(
  how: string | null | undefined,
  t: KeykeeperRecoveryTranslateFn,
): string | null {
  const key =
    how != null && Object.prototype.hasOwnProperty.call(HOW_WORDS, how) ? HOW_WORDS[how] : null;
  return key == null ? null : t(key);
}

/** "December 15 at 10:41 AM", in the person's locale and time zone; null for no date. */
export function keykeeperSignInWhenWords(
  serverDate: string | null | undefined,
  t: KeykeeperRecoveryTranslateFn,
  locale?: string,
  timeZone?: string,
): string | null {
  const when = keykeeperRecoveryWhen(serverDate, locale, timeZone);
  return when == null ? null : t("keykeeperSignInHistoryWhen", when.date, when.time);
}

/**
 * Where a sign-in came from: "Berlin, Germany (203.0.113.7)", the place
 * alone, or the address alone in parentheses; null when neither is known.
 */
export function keykeeperSignInWhereWords(
  location: string | null,
  ipAddress: string | null,
): string | null {
  if (location != null) {
    return ipAddress != null ? `${location} (${ipAddress})` : location;
  }
  return ipAddress != null ? `(${ipAddress})` : null;
}

/**
 * A row of the history, in the design's form: "Web vault in Firefox, Berlin,
 * Germany (203.0.113.7), December 15 at 10:41 AM, with your master password".
 * Without a place, the address follows the device: "CLI on Linux
 * (127.0.0.1), ...". What isn't known is left out.
 */
export function keykeeperSignInRowWords(
  row: Pick<KeykeeperSignIn, "device" | "location" | "ipAddress" | "date" | "how">,
  t: KeykeeperRecoveryTranslateFn,
  locale?: string,
  timeZone?: string,
): string {
  const device = row.device ?? t("keykeeperRecoveryUnknownDevice");
  const parts: string[] = [];
  if (row.location == null && row.ipAddress != null) {
    parts.push(`${device} (${row.ipAddress})`);
  } else {
    parts.push(device);
    const where = keykeeperSignInWhereWords(row.location, row.ipAddress);
    if (where != null) {
      parts.push(where);
    }
  }
  const when = keykeeperSignInWhenWords(row.date, t, locale, timeZone);
  if (when != null) {
    parts.push(when);
  }
  const how = keykeeperSignInHowWords(row.how, t);
  if (how != null) {
    parts.push(how);
  }
  return parts.join(", ");
}
