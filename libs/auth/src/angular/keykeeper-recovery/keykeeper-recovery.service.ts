// Keykeeper: the account recovery this device is following, from "Forgot your
// master password?" or "I lost my second step" to the wait (DESIGN.md, "The
// recovery code (D47.1)", "Using it", steps 1 to 5, and "A lost second step
// (D47.4)"). The step it's at stays in memory for the pages; once the server
// gives the request's id and this device's token, the request is also kept in
// the browser's own storage (the web vault's local storage, the extension's
// disk storage), by server address and email, so someone can close the
// browser and come back to it from the sign-in page. Never the proof or the
// words: those stay in memory. What a release gave is kept with it only until
// the request's end (kept-recovery.ts), and every recovery page sweeps what's
// past its end out of storage when it opens (`sweep`).

import { inject, Injectable } from "@angular/core";
import { combineLatest, firstValueFrom, map, Observable, of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  KEYKEEPER_RECOVERY_REQUESTS,
  KeykeeperKeptRecoveries,
  KeykeeperKeptRecoveryRequest,
  KeykeeperKeptRelease,
  keykeeperLiveKeptRecoveries,
  keykeeperRecoveryKey,
  KeykeeperReleaseToKeep,
  keykeeperStampRelease,
} from "@bitwarden/common/auth/keykeeper/kept-recovery";
import {
  keykeeperRecoveryRequestStatus,
  KeykeeperRecoveryStage,
  KeykeeperRecoveryStatus,
  keykeeperRecoveryWhen,
} from "@bitwarden/common/auth/keykeeper/recovery-request";
import { fetchKeykeeperSecondStepConfig } from "@bitwarden/common/auth/keykeeper/second-step-config";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { GlobalStateProvider } from "@bitwarden/common/platform/state";

/** Our pages, the same in the web vault and the extension. */
export const KEYKEEPER_RECOVERY_ROUTES = {
  forgot: "/keykeeper-recovery",
  code: "/keykeeper-recovery/code",
  emailCode: "/keykeeper-recovery/email-code",
  waiting: "/keykeeper-recovery/waiting",
  finish: "/keykeeper-recovery/finish",
  lostSecondStep: "/keykeeper-recovery/lost-second-step",
} as const;

export {
  KEYKEEPER_RECOVERY_REQUESTS,
  keykeeperRecoveryKey,
  type KeykeeperKeptRecoveryRequest,
  type KeykeeperKeptRelease,
};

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

export { keykeeperRecoveryWhen };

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
    ]).pipe(
      // Read as it may still be used now: storage that skips the
      // deserializer gives it back as it was stored.
      map(
        ([env, kept]) =>
          keykeeperLiveKeptRecoveries(kept)[keykeeperRecoveryKey(env.getApiUrl(), address)] ?? null,
      ),
    );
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
   * `email`, so the page can finish after a close or a reload, stamped with
   * when, until the request's end: 7 days after the release.
   */
  async keepRelease(email: string, released: KeykeeperReleaseToKeep): Promise<void> {
    const key = await this.storageKey(email);
    if (key == null || this.stateProvider == null) {
      return;
    }
    const stamped = keykeeperStampRelease(released);
    await this.stateProvider
      .get(KEYKEEPER_RECOVERY_REQUESTS)
      .update((kept) => ({ ...(kept ?? {}), [key]: { ...kept![key], released: stamped } }), {
        shouldUpdate: (kept) => kept?.[key] != null,
      });
  }

  /**
   * Sweeps every kept request past its end out of storage. Every recovery
   * page does this when it opens, and each app when it starts.
   */
  async sweep(): Promise<void> {
    if (this.stateProvider == null) {
      return;
    }
    try {
      await new KeykeeperKeptRecoveries(this.stateProvider).sweep();
    } catch {
      // Storage that can't be written now is swept at the next page or start.
    }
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
