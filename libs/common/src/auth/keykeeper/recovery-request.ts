// Keykeeper: an account recovery request as the server answers it (DESIGN.md,
// "The recovery code (D47.1)", "Using it", and "A lost second step (D47.4)").
// Each step of a recovery on the token endpoint is a 400 that carries
// `KeykeeperRecovery`, not a failure: the second step, the code by email, or
// the wait. These are its shapes, read strictly, the call a device makes
// without a session to ask how its request stands, and the sentence a page
// shows when a step is refused.

import { ApiService } from "../../abstractions/api.service";
import { ErrorResponse } from "../../models/response/error.response";
import {
  PLAIN_ERRORS,
  plainErrorMessage,
  plainSentence,
} from "../../platform/keykeeper/plain-errors";

/**
 * The account has a second step that counts here (an authenticator app, or a
 * security key or passkey): the device sends the first step again with it.
 * There's no request yet, so no id or token.
 */
export type KeykeeperRecoverySecondStepStage = {
  stage: "second-step";
  /** Whether "I lost my second step too" may be offered. */
  lostSecondStep: boolean;
};

/** A code went to the account's email; the next step sends it. */
export type KeykeeperRecoveryEmailStage = {
  stage: "email";
  id: string;
  /** This device's token for the request: 43 characters, base64url. */
  token: string;
  /** "code" (the recovery code) or "second-step" (a lost second step). */
  kind: string;
  /** The address it went to, masked ("an**@example.test"). */
  emailTo: string;
  /** When the code stops working. */
  expiresAt: string | null;
};

/** The request is waiting; it opens on this device at `endsAt`. */
export type KeykeeperRecoveryWaitingStage = {
  stage: "waiting";
  id: string;
  /** Only when no email stage came first (a server without email). */
  token: string | null;
  kind: string;
  startedAt: string | null;
  endsAt: string;
  /** Two-step login is turned off when it finishes. */
  endsTwoStep: boolean;
};

export type KeykeeperRecoveryStage =
  KeykeeperRecoverySecondStepStage | KeykeeperRecoveryEmailStage | KeykeeperRecoveryWaitingStage;

/** How a request stands, as `POST /api/keykeeper/recovery/requests/<id>/status` says. */
export type KeykeeperRecoveryStatus = {
  id: string;
  kind: string;
  /** Any state: email, second-step, waiting, released, done, canceled, expired. */
  stage: string;
  startedAt: string | null;
  endsAt: string | null;
  /** Null while the request is open; otherwise why it ended, in the server's words. */
  message: string | null;
  /** The server's clock, to correct this device's. */
  serverDate: string | null;
  /**
   * Whether it ends with two-step login off, as it is now: an admin's reset
   * takes that out of it. Null from a server that doesn't say.
   */
  endsTwoStep?: boolean | null;
};

/** Tokens the server hands out: 32 random bytes, base64url without padding. */
const REQUEST_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

/**
 * A server date (RFC 3339, UTC, with microseconds) as epoch milliseconds, or
 * null when it isn't one. Only the first three digits of a fraction count.
 */
export function keykeeperParseServerDate(value: unknown): number | null {
  const date = text(value);
  if (date == null) {
    return null;
  }
  const at = Date.parse(date.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isNaN(at) ? null : at;
}

/**
 * A date and a time without seconds, in the person's locale and time zone,
 * for "on December 18 at 10:41"; null for a date that isn't one.
 */
export function keykeeperRecoveryWhen(
  serverDate: string | null | undefined,
  locale?: string,
  timeZone?: string,
): { date: string; time: string } | null {
  const at = keykeeperParseServerDate(serverDate);
  if (at == null) {
    return null;
  }
  const format = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(at);
    } catch {
      // A locale the browser doesn't know: its own.
      return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(at);
    }
  };
  return {
    date: format({ month: "long", day: "numeric" }),
    time: format({ hour: "numeric", minute: "2-digit" }),
  };
}

/** The names in a server's list, or none. */
export function keykeeperNames(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((name): name is string => typeof name === "string" && name.trim() !== "")
    : [];
}

/**
 * What happens to a delete whose person is these organizations' only owner:
 * it won't go through unless they hand over first, and what that takes. Never
 * that the account will be deleted, which it won't be (DESIGN.md, "Deleting an
 * account", "By the emailed link").
 */
export function keykeeperOnlyOwnerDelete(
  onlyOwnerOf: string[],
  when: { date: string; time: string } | null,
  t: (key: string, ...args: string[]) => string,
  locale?: string,
): string {
  const stays =
    onlyOwnerOf.length === 1
      ? t("keykeeperDeleteOnlyOwner", onlyOwnerOf[0])
      : t("keykeeperDeleteOnlyOwnerOfSeveral", listed(onlyOwnerOf, locale));
  return when == null
    ? stays
    : `${stays} ${t("keykeeperDeleteOnlyOwnerUntil", when.date, when.time)}`;
}

function listed(names: string[], locale?: string): string {
  const options = { style: "long", type: "conjunction" } as const;
  try {
    return new Intl.ListFormat(locale, options).format(names);
  } catch {
    // A locale the browser doesn't know: its own.
    return new Intl.ListFormat(undefined, options).format(names);
  }
}

const date = (value: unknown): string | null =>
  keykeeperParseServerDate(value) == null ? null : (value as string);

/**
 * A step's `KeykeeperRecovery`, or null when it isn't one this device can go
 * on with: an email stage without an id and a token, or a wait without an end.
 */
export function keykeeperParseRecoveryStage(raw: unknown): KeykeeperRecoveryStage | null {
  if (raw == null || typeof raw !== "object") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  switch (r.stage) {
    case "second-step":
      return { stage: "second-step", lostSecondStep: r.lostSecondStep === true };
    case "email": {
      const id = text(r.id);
      const token = text(r.token);
      const kind = text(r.kind);
      if (id == null || token == null || !REQUEST_TOKEN.test(token) || kind == null) {
        return null;
      }
      return {
        stage: "email",
        id,
        token,
        kind,
        emailTo: text(r.emailTo) ?? "",
        expiresAt: date(r.expiresAt),
      };
    }
    case "waiting": {
      const id = text(r.id);
      const kind = text(r.kind);
      const endsAt = date(r.endsAt);
      const token = text(r.token);
      if (id == null || kind == null || endsAt == null) {
        return null;
      }
      return {
        stage: "waiting",
        id,
        token: token != null && REQUEST_TOKEN.test(token) ? token : null,
        kind,
        startedAt: date(r.startedAt),
        endsAt,
        endsTwoStep: r.endsTwoStep === true,
      };
    }
  }
  return null;
}

/** The request's stages while it's open; any other has ended. */
const OPEN_STAGES = ["email", "second-step", "waiting", "released"];

/** Whether a status says the request has ended (canceled, expired, or done). */
export function keykeeperRecoveryEnded(status: KeykeeperRecoveryStatus): boolean {
  return status.message != null || !OPEN_STAGES.includes(status.stage);
}

/**
 * How this device's request stands, by its id and token (no session). An
 * unknown request or a wrong token is a 404, "This request has ended. Start
 * again.", thrown as the ErrorResponse it is.
 */
export async function keykeeperRecoveryRequestStatus(
  api: Pick<ApiService, "send">,
  id: string,
  token: string,
): Promise<KeykeeperRecoveryStatus> {
  const r = await api.send(
    "POST",
    `/keykeeper/recovery/requests/${encodeURIComponent(id)}/status`,
    { token },
    false,
    true,
  );
  return {
    id: text(r?.id) ?? id,
    kind: text(r?.kind) ?? "",
    stage: text(r?.stage) ?? "",
    startedAt: date(r?.startedAt),
    endsAt: date(r?.endsAt),
    message: text(r?.message),
    serverDate: date(r?.serverDate),
    endsTwoStep: typeof r?.endsTwoStep === "boolean" ? r.endsTwoStep : null,
  };
}

/**
 * What a page says when a step of a recovery is refused: the server's own
 * sentence, a 429's too ("Too many wrong second steps. Try again tomorrow.",
 * "A code was sent three times already. ..."), in plain words where upstream's
 * server says it unplainly ("Invalid TOTP code! ..."); ours where it gave none
 * or can't be shown. Every other error as `plainErrorMessage` says it.
 */
export function keykeeperRecoveryErrorText(e: unknown): string {
  if (e instanceof ErrorResponse && e.statusCode === 429) {
    const sentence = e.getSingleMessage();
    return typeof sentence === "string"
      ? plainSentence(sentence, PLAIN_ERRORS.tooMany)
      : PLAIN_ERRORS.tooMany;
  }
  return plainErrorMessage(e);
}
