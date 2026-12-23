// Keykeeper: the account recovery this device is following, from "Forgot your
// master password?" or "I lost my second step" to the wait (DESIGN.md, "The
// recovery code (D47.1)", "Using it", steps 1 to 5, and "A lost second step
// (D47.4)"). The step it's at stays in memory for the pages; once the server
// gives the request's id and this device's token, the request is also kept in
// the browser's own storage (the web vault's local storage, the extension's
// disk storage), by server address and email, so someone can close the
// browser and come back to it from the sign-in page. Never the proof or the
// words: those stay in memory.

import { inject, Injectable } from "@angular/core";
import { combineLatest, firstValueFrom, map, Observable, of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  keykeeperParseServerDate,
  keykeeperRecoveryRequestStatus,
  KeykeeperRecoveryStage,
  KeykeeperRecoveryStatus,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { fetchKeykeeperSecondStepConfig } from "@bitwarden/common/auth/keykeeper/second-step-config";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import {
  GlobalStateProvider,
  KeyDefinition,
  KEYKEEPER_DISK,
} from "@bitwarden/common/platform/state";

/** Our pages, the same in the web vault and the extension. */
export const KEYKEEPER_RECOVERY_ROUTES = {
  forgot: "/keykeeper-recovery",
  code: "/keykeeper-recovery/code",
  emailCode: "/keykeeper-recovery/email-code",
  waiting: "/keykeeper-recovery/waiting",
  finish: "/keykeeper-recovery/finish",
  lostSecondStep: "/keykeeper-recovery/lost-second-step",
} as const;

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
   * all of it what the server keeps too and opens only with the words (the
   * wrap, and the private keys under the user key), so a page closed while
   * the new master password and code are written can still finish with a
   * fresh session, which carries none of it (DESIGN.md, "The recovery
   * session", "Finishing in time").
   */
  released?: KeykeeperKeptRelease;
};

/** What a request's release gave, kept with the request until it finishes. */
export type KeykeeperKeptRelease = {
  wrap: string;
  userId: string;
  privateKey: string;
  kemPrivateKey: string | null;
  kdf: { kdfType: number; iterations: number; memory?: number; parallelism?: number };
};

const whole = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

/** A kept release as storage gives it back, or undefined when it isn't whole. */
function readKeptRelease(value: unknown): KeykeeperKeptRelease | undefined {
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
  if (
    wrap == null ||
    userId == null ||
    privateKey == null ||
    kdfType == null ||
    iterations == null
  ) {
    return undefined;
  }
  return {
    wrap,
    userId,
    privateKey,
    kemPrivateKey: text(r.kemPrivateKey),
    kdf: { kdfType, iterations, memory: whole(k.memory), parallelism: whole(k.parallelism) },
  };
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

/** Kept requests as storage gives them back, dropping any that aren't whole. */
function readKeptRequests(value: unknown): Record<string, KeykeeperKeptRecoveryRequest> {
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
    kept[key] = {
      id,
      token,
      kind,
      endsAt: keykeeperParseServerDate(r.endsAt) == null ? null : (r.endsAt as string),
      endsTwoStep: r.endsTwoStep === true,
      released: readKeptRelease(r.released),
    };
  }
  return kept;
}

/** Requests this device is following, by server address and email. */
export const KEYKEEPER_RECOVERY_REQUESTS = new KeyDefinition<
  Record<string, KeykeeperKeptRecoveryRequest>
>(KEYKEEPER_DISK, "recoveryRequests", { deserializer: readKeptRequests });

/** Where a request is kept: the server's address and the email, lowercased. */
export function keykeeperRecoveryKey(serverAddress: string, email: string): string {
  return `${serverAddress} ${email.trim().toLowerCase()}`;
}

/** The request in progress on this page, in memory. */
export type KeykeeperRecoveryInProgress = {
  email: string;
  /** "code" or "second-step"; the server's word once it gives one. */
  kind: string;
  /** Whether "I lost my second step too" may be offered at the second step. */
  lostSecondStep: boolean;
  id: string | null;
  token: string | null;
  /** Where the code by email went, masked. */
  emailTo: string | null;
  /** When the code by email stops working. */
  expiresAt: string | null;
  endsAt: string | null;
  endsTwoStep: boolean;
};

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

@Injectable({ providedIn: "root" })
export class KeykeeperRecoveryService {
  private readonly stateProvider = inject(GlobalStateProvider, { optional: true });
  private readonly environmentService = inject(EnvironmentService, { optional: true });
  private readonly apiService = inject(ApiService, { optional: true });

  private current: KeykeeperRecoveryInProgress | null = null;

  /** Starts following a new recovery for `email`. */
  begin(email: string, kind: "code" | "second-step"): void {
    this.current = {
      email: email.trim(),
      kind,
      lostSecondStep: false,
      id: null,
      token: null,
      emailTo: null,
      expiresAt: null,
      endsAt: null,
      endsTwoStep: false,
    };
  }

  /** The request in progress on this page, if any. */
  inProgress(): KeykeeperRecoveryInProgress | null {
    return this.current == null ? null : { ...this.current };
  }

  /**
   * Takes a step's answer: where the request stands now, and, once the
   * server gave its id and this device's token, keeps it on this device.
   */
  async record(stage: KeykeeperRecoveryStage): Promise<void> {
    const current = (this.current ??= {
      email: "",
      kind: "code",
      lostSecondStep: false,
      id: null,
      token: null,
      emailTo: null,
      expiresAt: null,
      endsAt: null,
      endsTwoStep: false,
    });
    switch (stage.stage) {
      case "second-step":
        current.lostSecondStep = stage.lostSecondStep;
        return;
      case "email":
        current.id = stage.id;
        current.token = stage.token;
        current.kind = stage.kind;
        current.emailTo = stage.emailTo;
        current.expiresAt = stage.expiresAt;
        break;
      case "waiting":
        current.token = stage.token ?? (current.id === stage.id ? current.token : null);
        current.id = stage.id;
        current.kind = stage.kind;
        current.endsAt = stage.endsAt;
        current.endsTwoStep = stage.endsTwoStep;
        break;
    }
    if (current.id != null && current.token != null && current.email !== "") {
      await this.keep(current.email, {
        id: current.id,
        token: current.token,
        kind: current.kind,
        endsAt: current.endsAt,
        endsTwoStep: current.endsTwoStep,
      });
    }
  }

  /** The request kept on this device for `email` on this server, as it changes. */
  kept$(email: string | null | undefined): Observable<KeykeeperKeptRecoveryRequest | null> {
    const address = (email ?? "").trim();
    if (address === "" || this.stateProvider == null || this.environmentService == null) {
      return of(null);
    }
    return combineLatest([
      this.environmentService.environment$,
      this.stateProvider.get(KEYKEEPER_RECOVERY_REQUESTS).state$,
    ]).pipe(map(([env, kept]) => kept?.[keykeeperRecoveryKey(env.getApiUrl(), address)] ?? null));
  }

  /** Follows the request kept for `email` again ("Go to it"); false when there's none. */
  async resume(email: string): Promise<boolean> {
    const kept = await firstValueFrom(this.kept$(email));
    if (kept == null) {
      return false;
    }
    this.current = {
      email: email.trim(),
      kind: kept.kind,
      lostSecondStep: false,
      id: kept.id,
      token: kept.token,
      emailTo: null,
      expiresAt: null,
      endsAt: kept.endsAt,
      endsTwoStep: kept.endsTwoStep,
    };
    return true;
  }

  /**
   * Keeps what the request's release gave beside the kept request for
   * `email`, so the page can finish after a close or a reload.
   */
  async keepRelease(email: string, released: KeykeeperKeptRelease): Promise<void> {
    const key = await this.storageKey(email);
    if (key == null || this.stateProvider == null) {
      return;
    }
    await this.stateProvider
      .get(KEYKEEPER_RECOVERY_REQUESTS)
      .update((kept) => ({ ...(kept ?? {}), [key]: { ...kept![key], released } }), {
        shouldUpdate: (kept) => kept?.[key] != null,
      });
  }

  /** Forgets the request in progress: finished, canceled, or ended. */
  async forget(): Promise<void> {
    const email = this.current?.email ?? "";
    this.current = null;
    const key = await this.storageKey(email);
    if (key == null || this.stateProvider == null) {
      return;
    }
    await this.stateProvider.get(KEYKEEPER_RECOVERY_REQUESTS).update(
      (kept) => {
        const rest = { ...(kept ?? {}) };
        delete rest[key];
        return rest;
      },
      { shouldUpdate: (kept) => kept?.[key] != null },
    );
  }

  /** How the request in progress stands, as the server says. */
  async status(): Promise<KeykeeperRecoveryStatus> {
    const current = this.current;
    if (current?.id == null || current.token == null || this.apiService == null) {
      throw new Error("There's no request to ask about.");
    }
    return await keykeeperRecoveryRequestStatus(this.apiService, current.id, current.token);
  }

  /** Whether this server sends email (`GET /api/config`); yes when it doesn't say. */
  async sendsEmail(): Promise<boolean> {
    return (await fetchKeykeeperSecondStepConfig(this.apiService)).sendsEmail;
  }

  private async keep(email: string, request: KeykeeperKeptRecoveryRequest): Promise<void> {
    const key = await this.storageKey(email);
    if (key == null || this.stateProvider == null) {
      return;
    }
    await this.stateProvider
      .get(KEYKEEPER_RECOVERY_REQUESTS)
      .update((kept) => ({ ...(kept ?? {}), [key]: request }));
  }

  private async storageKey(email: string): Promise<string | null> {
    if (email.trim() === "" || this.environmentService == null) {
      return null;
    }
    const env = await firstValueFrom(this.environmentService.environment$);
    return keykeeperRecoveryKey(env.getApiUrl(), email);
  }
}
