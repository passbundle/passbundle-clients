// Keykeeper: what the pages an email's links open in the web vault send, with
// no session (DESIGN.md, "Notices and Cancel", "Cancel", and "Sign-in history
// and 'This wasn't me'", in the meta repo): "This wasn't me: cancel it" and
// "Keep my account" (`#/recovery-cancel`), "That wasn't me: sign that device
// out" (`#/recovery-sign-out`), and "This wasn't me" (`#/not-me`). A link's
// token is after the `#`, so it never reaches a server's log; it goes to the
// server only in a request's body, once the person says yes. Only the
// not-me link has a question first (`about`), which changes nothing.

import { ApiService } from "../../abstractions/api.service";

import { KeykeeperLocationSource } from "./new-device-check";
import { keykeeperParseServerDate } from "./recovery-request";
import { keykeeperParseLocationSource } from "./sign-ins";

/** An email link's token: 32 random bytes, base64url without padding. */
const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

/** A link's `t`, or null when it's missing or isn't a token (a link cut short): nothing is sent. */
export function keykeeperEmailLinkToken(value: unknown): string | null {
  return typeof value === "string" && LINK_TOKEN.test(value) ? value : null;
}

/** What `POST /api/keykeeper/recovery/cancel-by-email` canceled. */
export type KeykeeperCanceledByEmail = {
  /** "code", "second-step", "pin-reset", "delete", "strict-off", or "passkey-only-off". */
  kind: string;
  /** The device that asked, in the server's words. */
  device: string | null;
  /** It was canceled after that device received the vault's key. */
  afterRelease: boolean;
};

/** "This wasn't me: cancel it" and "Keep my account": cancels the request the email was about. */
export async function keykeeperCancelByEmail(
  api: Pick<ApiService, "send">,
  token: string,
): Promise<KeykeeperCanceledByEmail> {
  const r = await api.send("POST", "/keykeeper/recovery/cancel-by-email", { token }, false, true);
  return {
    kind: text(r?.kind) ?? "",
    device: text(r?.device),
    afterRelease: r?.afterRelease === true,
  };
}

/**
 * "That wasn't me: sign that device out": signs out the device whose session
 * canceled the person's request. The device it signed out, in the server's
 * words.
 */
export async function keykeeperSignOutByEmail(
  api: Pick<ApiService, "send">,
  token: string,
): Promise<string | null> {
  const r = await api.send("POST", "/keykeeper/recovery/sign-out-by-email", { token }, false, true);
  return text(r?.signedOut);
}

/** What a "This wasn't me" link is about, from `POST /api/keykeeper/not-me/about`. */
export type KeykeeperNotMeLink = {
  device: string | null;
  at: string | null;
  /** A sign-in's `how`, or null for a reset from a device that still unlocks. */
  how: string | null;
  ipAddress: string | null;
  location: string | null;
  locationSource: KeykeeperLocationSource | null;
  /** That device set a new master password: the person no longer knows it. */
  newPasswordSet: boolean;
};

/** What a "This wasn't me" link is about. Changes nothing on the server. */
export async function keykeeperNotMeAbout(
  api: Pick<ApiService, "send">,
  token: string,
): Promise<KeykeeperNotMeLink> {
  const r = await api.send("POST", "/keykeeper/not-me/about", { token }, false, true);
  return {
    device: text(r?.device),
    at: keykeeperParseServerDate(r?.at) == null ? null : (r.at as string),
    how: text(r?.how),
    ipAddress: text(r?.ipAddress),
    location: text(r?.location),
    locationSource: keykeeperParseLocationSource(r?.locationSource),
    newPasswordSet: r?.newPasswordSet === true,
  };
}

/** What `POST /api/keykeeper/not-me` did. */
export type KeykeeperNotMeDone = {
  /** The device signed out, in the server's words. */
  signedOut: string | null;
  /** Every device asks for a new master password at its next unlock. */
  mustChangePassword: boolean;
  /** That device had set a new master password. */
  newPasswordSet: boolean;
};

/**
 * "This wasn't me": signs that device out, cancels every open request, and
 * marks the account so every device asks for a new master password at its
 * next unlock. Works once.
 */
export async function keykeeperNotMe(
  api: Pick<ApiService, "send">,
  token: string,
): Promise<KeykeeperNotMeDone> {
  const r = await api.send("POST", "/keykeeper/not-me", { token }, false, true);
  return {
    signedOut: text(r?.signedOut),
    mustChangePassword: r?.mustChangePassword === true,
    newPasswordSet: r?.newPasswordSet === true,
  };
}
