// Keykeeper: what the pages an email's links open in the web vault send, with
// no session (DESIGN.md, "Notices and Cancel", "Cancel", and "Sign-in history
// and 'This wasn't me'", in the meta repo): "This wasn't me: cancel it" and
// "Keep my account" (`#/recovery-cancel`), "That wasn't me: sign that device
// out" (`#/recovery-sign-out`), and "This wasn't me" (`#/not-me`). A link's
// token is after the `#`, so it never reaches a server's log; it goes to the
// server only in a request's body, once the person says yes. The not-me and
// cancel links ask the server what they're about first (`about`), which
// changes nothing. A
// signed-in device's own "This wasn't me" for a recovery is here too, since it
// says what the link's page says.

import { ApiService } from "../../abstractions/api.service";

import { KeykeeperLocationSource } from "./new-device-check";
import { keykeeperNames, keykeeperParseServerDate } from "./recovery-request";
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

/**
 * Upstream's emailed delete link (`POST /api/accounts/delete-recover-token`
 * with the link's user id and token), which starts a 7-day wait instead of
 * deleting: when the account will be deleted, the request's end, or null when
 * the answer doesn't say; and the organizations that keep the account, since
 * its person is their only owner. The same comes back for a link followed
 * again while it waits.
 */
export async function keykeeperDeleteByEmailLink(
  api: Pick<ApiService, "send">,
  link: { userId: string; token: string },
): Promise<{ endsAt: string | null; onlyOwnerOf: string[] }> {
  const r = await api.send(
    "POST",
    "/accounts/delete-recover-token",
    { userId: link.userId, token: link.token },
    false,
    true,
  );
  return {
    endsAt: keykeeperParseServerDate(r?.endsAt) == null ? null : (r.endsAt as string),
    onlyOwnerOf: keykeeperNames(r?.onlyOwnerOf),
  };
}

/** What a cancel email's link would cancel, from `POST /api/keykeeper/recovery/cancel-by-email/about`. */
export type KeykeeperCancelLink = {
  /** "code", "second-step", "pin-reset", "delete", "strict-off", or "passkey-only-off". */
  kind: string;
  /** The device that started it, in the server's words; none for a delete. */
  device: string | null;
  startedAt: string | null;
  /** When its wait ends. */
  endsAt: string | null;
  /**
   * Whether the link can cancel it: not a request an organization's policy
   * started (or took over), which only the policy cancels.
   */
  mayCancel: boolean;
};

/** What a cancel email's link is about. Changes nothing; the link still works after. */
export async function keykeeperCancelLinkAbout(
  api: Pick<ApiService, "send">,
  token: string,
): Promise<KeykeeperCancelLink> {
  const r = await api.send(
    "POST",
    "/keykeeper/recovery/cancel-by-email/about",
    { token },
    false,
    true,
  );
  return {
    kind: text(r?.kind) ?? "",
    device: text(r?.device),
    startedAt: keykeeperParseServerDate(r?.startedAt) == null ? null : (r.startedAt as string),
    endsAt: keykeeperParseServerDate(r?.endsAt) == null ? null : (r.endsAt as string),
    mayCancel: r?.mayCancel !== false,
  };
}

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
  return readNotMeDone(r);
}

/**
 * "This wasn't me" from a signed-in device, for a recovery another device
 * finished (the notice "Your account was recovered on <device> at <time>."):
 * `POST /api/keykeeper/recovered/<id>/not-me` with this device's session. It
 * does what the "finished" email's link does about that recovery's device.
 * A recovery it can't answer is refused with a 404, which changes nothing.
 */
export async function keykeeperRecoveredNotMe(
  api: Pick<ApiService, "send">,
  requestId: string,
): Promise<KeykeeperNotMeDone> {
  const r = await api.send(
    "POST",
    `/keykeeper/recovered/${encodeURIComponent(requestId)}/not-me`,
    null,
    true,
    true,
  );
  return readNotMeDone(r);
}

function readNotMeDone(r: Record<string, unknown> | null | undefined): KeykeeperNotMeDone {
  return {
    signedOut: text(r?.signedOut),
    mustChangePassword: r?.mustChangePassword === true,
    newPasswordSet: r?.newPasswordSet === true,
  };
}

/** What a "This wasn't me" page says once it's done. */
export type KeykeeperNotMeDoneWords = {
  sentence: string;
  /** Once back in, a key change: that device had the vault's key. */
  changeKeyLater: boolean;
};

/**
 * What every "This wasn't me" says once done, the email link's page and a
 * signed-in device's alike: where that device had set a new master password,
 * the person no longer knows it, so to get back in their own way and change
 * the encryption key once back; otherwise that every device asks for a new
 * master password at its next unlock; for an account without a master
 * password, only that the device was signed out.
 */
export function keykeeperNotMeDoneWords(
  done: KeykeeperNotMeDone,
  device: string,
  t: (key: string, ...args: string[]) => string,
  newPasswordSet = false,
): KeykeeperNotMeDoneWords {
  const signedOut = done.signedOut ?? device;
  if (done.newPasswordSet || newPasswordSet) {
    return { sentence: t("keykeeperNotMeSignedOutNewPassword", signedOut), changeKeyLater: true };
  }
  if (done.mustChangePassword) {
    return { sentence: t("keykeeperNotMeSignedOut", signedOut), changeKeyLater: false };
  }
  return { sentence: t("keykeeperDeviceSignedOut", signedOut), changeKeyLater: false };
}
