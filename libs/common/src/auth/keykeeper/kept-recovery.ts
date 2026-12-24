// Keykeeper: what this device keeps of an account recovery it's following,
// so someone can close the browser and come back to it from the sign-in page
// (DESIGN.md, "The recovery code (D47.1)", "Using it", step 5): the request's
// id and this device's token, by server address and email, in the browser's
// own storage (the web vault's local storage, the extension's disk storage).
// Never the proof or the words.
//
// Once the server opens the request after the wait, its first answer carries
// what it never sends again: the wrap (the user key under the old code's wrap
// key), the account's id, its private keys under the user key, and its KDF
// settings, all of it something only the words open. That's kept with the
// request so a page closed while the new master password and code are written
// can still finish with a fresh session. It's kept only until the request's
// own end, its release plus the 7 days the server allows a fresh session, and
// it goes sooner: when the request ends, is canceled, or finishes, at any
// sign-in to that account on that server, and at its sign-out. Every load of
// the recovery pages and every app start sweeps what's past its end out of
// storage.

import { firstValueFrom } from "rxjs";

import { GlobalStateProvider, KEYKEEPER_DISK, KeyDefinition } from "@bitwarden/state";

import { EnvironmentService } from "../../platform/abstractions/environment.service";
import { UserId } from "../../types/guid";
import { AccountService } from "../abstractions/account.service";

import { keykeeperParseServerDate } from "./recovery-request";

/** How long after a release the server gives a fresh session, and so how long its wrap is kept. */
export const KEYKEEPER_RELEASE_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** A request kept on this device so someone can come back to it. */
export type KeykeeperKeptRecoveryRequest = {
  id: string;
  /** This device's token for the request. */
  token: string;
  /** "code" or "second-step". */
  kind: string;
  /** When it opens; null until the wait starts. */
  endsAt: string | null;
  /** Two-step login is turned off when it finishes. */
  endsTwoStep: boolean;
  /**
   * Once the server opened it after the wait: what only that answer carries,
   * until the request's end (DESIGN.md, "The recovery session", "Finishing
   * in time").
   */
  released?: KeykeeperKeptRelease;
};

/** What a request's release gave, kept with the request until the request ends. */
export type KeykeeperKeptRelease = {
  wrap: string;
  userId: string;
  privateKey: string;
  kemPrivateKey: string | null;
  kdf: { kdfType: number; iterations: number; memory?: number; parallelism?: number };
  /** When this device got it (ISO 8601, this device's clock). */
  releasedAt: string;
  /** When the request can no longer finish: `releasedAt` plus 7 days. */
  endsAt: string;
};

/** What a release gave, before this device stamps when. */
export type KeykeeperReleaseToKeep = Omit<KeykeeperKeptRelease, "releasedAt" | "endsAt">;

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

const whole = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const dateOf = (value: unknown): number | null => {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : at;
};

/**
 * A kept release as storage gives it back: undefined when it isn't whole or
 * has no end that fits its release, null when its end has passed.
 */
function readKeptRelease(value: unknown, now: number): KeykeeperKeptRelease | null | undefined {
  if (value == null || typeof value !== "object") {
    return undefined;
  }
  const r = value as Record<string, unknown>;
  const k = (r.kdf ?? {}) as Record<string, unknown>;
  const wrap = text(r.wrap);
  const userId = text(r.userId);
  const privateKey = text(r.privateKey);
  const kdfType = whole(k.kdfType);
  const iterations = whole(k.iterations);
  const releasedAt = dateOf(r.releasedAt);
  const endsAt = dateOf(r.endsAt);
  if (
    wrap == null ||
    userId == null ||
    privateKey == null ||
    kdfType == null ||
    iterations == null ||
    releasedAt == null ||
    endsAt == null ||
    endsAt < releasedAt ||
    endsAt - releasedAt > KEYKEEPER_RELEASE_KEPT_MS
  ) {
    return undefined;
  }
  if (endsAt <= now) {
    return null;
  }
  return {
    wrap,
    userId,
    privateKey,
    kemPrivateKey: text(r.kemPrivateKey),
    kdf: { kdfType, iterations, memory: whole(k.memory), parallelism: whole(k.parallelism) },
    releasedAt: r.releasedAt as string,
    endsAt: r.endsAt as string,
  };
}

/**
 * Kept requests as they may still be used at `now`: any that aren't whole are
 * dropped, a release that isn't whole is dropped from its request, and a
 * request whose release has ended is dropped altogether, since it can no
 * longer finish.
 */
export function keykeeperLiveKeptRecoveries(
  value: unknown,
  now: number = Date.now(),
): Record<string, KeykeeperKeptRecoveryRequest> {
  const kept: Record<string, KeykeeperKeptRecoveryRequest> = {};
  if (value == null || typeof value !== "object") {
    return kept;
  }
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const id = text(r.id);
    const token = text(r.token);
    const kind = text(r.kind);
    if (id == null || token == null || kind == null) {
      continue;
    }
    const released = readKeptRelease(r.released, now);
    if (released === null) {
      continue;
    }
    kept[key] = {
      id,
      token,
      kind,
      endsAt: keykeeperParseServerDate(r.endsAt) == null ? null : (r.endsAt as string),
      endsTwoStep: r.endsTwoStep === true,
      ...(released != null ? { released } : {}),
    };
  }
  return kept;
}

/** Requests this device is following, by server address and email. */
export const KEYKEEPER_RECOVERY_REQUESTS = new KeyDefinition<
  Record<string, KeykeeperKeptRecoveryRequest>
>(KEYKEEPER_DISK, "recoveryRequests", {
  deserializer: (value) => keykeeperLiveKeptRecoveries(value),
});

/** Where a request is kept: the server's address and the email, lowercased. */
export function keykeeperRecoveryKey(serverAddress: string, email: string): string {
  return `${serverAddress} ${email.trim().toLowerCase()}`;
}

/** A release stamped with when this device got it and when it stops being kept. */
export function keykeeperStampRelease(
  released: KeykeeperReleaseToKeep,
  now: number = Date.now(),
): KeykeeperKeptRelease {
  return {
    ...released,
    releasedAt: new Date(now).toISOString(),
    endsAt: new Date(now + KEYKEEPER_RELEASE_KEPT_MS).toISOString(),
  };
}

/**
 * The kept requests in storage, swept and forgotten from outside the
 * recovery pages: at app start, at a sign-in, and at a sign-out.
 */
export class KeykeeperKeptRecoveries {
  constructor(
    private readonly stateProvider: GlobalStateProvider,
    private readonly environmentService?: Pick<EnvironmentService, "environment$"> | null,
    private readonly accountService?: Pick<AccountService, "accounts$"> | null,
  ) {}

  /**
   * Rewrites what's kept without anything past its end. Always writes when
   * anything is stored: storage may still hold what a read already leaves out.
   */
  async sweep(now: number = Date.now()): Promise<void> {
    await this.stateProvider
      .get(KEYKEEPER_RECOVERY_REQUESTS)
      .update((stored) => keykeeperLiveKeptRecoveries(stored, now), {
        shouldUpdate: (stored) => stored != null,
      });
  }

  /** Forgets the request kept for `email` on the server at `serverAddress`, with all it holds. */
  async forget(serverAddress: string, email: string): Promise<void> {
    if (email.trim() === "") {
      return;
    }
    const key = keykeeperRecoveryKey(serverAddress, email);
    await this.stateProvider.get(KEYKEEPER_RECOVERY_REQUESTS).update(
      (stored) => {
        const rest = { ...(stored ?? {}) };
        delete rest[key];
        return rest;
      },
      { shouldUpdate: (stored) => stored?.[key] != null },
    );
  }

  /**
   * Forgets the request kept for an account's email on the server this
   * device uses now: after a sign-in to it (it got in, so the request isn't
   * needed here), and at its sign-out.
   */
  async forgetAccount(userId: UserId): Promise<void> {
    if (this.environmentService == null || this.accountService == null) {
      return;
    }
    const accounts = await firstValueFrom(this.accountService.accounts$);
    const email = accounts?.[userId]?.email ?? "";
    if (email.trim() === "") {
      return;
    }
    const env = await firstValueFrom(this.environmentService.environment$);
    await this.forget(env.getApiUrl(), email);
  }
}
