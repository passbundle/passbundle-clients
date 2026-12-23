// Keykeeper: the second step's check-up, shared by the web vault's vault page
// and the extension's popup (DESIGN.md, "Two-step login at sign-up (D47.2)",
// "The check-up, a week later"). Seven days after a second step was set up, if
// no sign-in has used it since, the server says the check-up is due
// (`GET /api/keykeeper/two-step-checkup`), and one line over the vault asks
// "Check your second step still works", in the two-step nudge's place, with
// Check it and Not now. Check it sends a code from the authenticator app (or a
// YubiKey), or a touch of the security key or passkey, to
// `POST /api/keykeeper/two-step-checkup`, which checks it as a sign-in would
// and answers whether it works. Not now is kept per account on this device,
// since the server keeps none, and asks again a day later.
//
// Loading never throws or waits on anything but the server: a server that
// can't be asked shows nothing, and a Not now that can't be kept still hides
// the line now.

import { firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserId } from "@bitwarden/common/types/guid";
import { KEYKEEPER_DISK, StateProvider, UserKeyDefinition } from "@bitwarden/state";

/** After Not now, the line asks again once this much time has passed. */
export const KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS = 24 * 60 * 60 * 1000;

/** When this account last said Not now to the check-up on this device (epoch milliseconds). */
export const KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT = new UserKeyDefinition<number | null>(
  KEYKEEPER_DISK,
  "twoStepCheckupNotNowAt",
  {
    deserializer: (value) => (typeof value === "number" && Number.isFinite(value) ? value : null),
    clearOn: [],
  },
);

/** The second steps the check-up can check, by the server's numbers. */
export const TwoStepCheckupProvider = Object.freeze({
  Authenticator: 0,
  YubiKey: 3,
  WebAuthn: 7,
} as const);
export type TwoStepCheckupProvider =
  (typeof TwoStepCheckupProvider)[keyof typeof TwoStepCheckupProvider];

const PROVIDERS: readonly number[] = Object.values(TwoStepCheckupProvider);

/** What `GET /api/keykeeper/two-step-checkup` says, with only the methods the check-up can check. */
export type TwoStepCheckupAnswer = {
  due: boolean;
  providers: TwoStepCheckupProvider[];
};

/** A check-up that's due here, and the methods it can check. */
export type TwoStepCheckupDue = {
  providers: TwoStepCheckupProvider[];
};

/** Reads the server's answer; anything it doesn't say counts as not due. */
export function parseTwoStepCheckup(raw: unknown): TwoStepCheckupAnswer {
  const r = (raw != null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const listed = Array.isArray(r.providers) ? r.providers : [];
  const providers = listed.filter(
    (p, i): p is TwoStepCheckupProvider =>
      typeof p === "number" && PROVIDERS.includes(p) && listed.indexOf(p) === i,
  );
  return { due: r.due === true && providers.length > 0, providers };
}

export type TwoStepCheckupDeps = {
  stateProvider?: StateProvider | null;
  accountService?: Pick<AccountService, "activeAccount$"> | null;
  now?: () => number;
};

export class KeykeeperTwoStepCheckup {
  private readonly now: () => number;

  constructor(
    private readonly apiService: Pick<ApiService, "send"> | null | undefined,
    private readonly deps: TwoStepCheckupDeps = {},
  ) {
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * The check-up to show, or null: when the server says it isn't due, or
   * can't be asked, or this account said Not now on this device in the last day.
   */
  async load(): Promise<TwoStepCheckupDue | null> {
    if (this.apiService == null) {
      return null;
    }
    let answer: TwoStepCheckupAnswer;
    try {
      answer = parseTwoStepCheckup(
        await this.apiService.send("GET", "/keykeeper/two-step-checkup", null, true, true),
      );
    } catch {
      return null;
    }
    if (!answer.due) {
      return null;
    }
    const saidNotNowAt = await this.readNotNowAt(await this.activeUserId());
    if (saidNotNowAt != null && this.now() - saidNotNowAt < KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS) {
      return null;
    }
    return { providers: answer.providers };
  }

  /** Not now: hides the line for this account on this device until a day has passed. */
  async notNow(): Promise<void> {
    const userId = await this.activeUserId();
    if (userId == null || this.deps.stateProvider == null) {
      return;
    }
    try {
      await this.deps.stateProvider
        .getUser(userId, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT)
        .update(() => this.now());
    } catch {
      // It asks again at the next unlock; nothing waits on it.
    }
  }

  /**
   * Checks a code (provider 0 or 3) or a key's assertion (provider 7, as
   * serializeWebAuthnAssertion writes it), as a sign-in would. Whether it
   * works; a refusal (too many tries, a session that ended) is thrown.
   */
  async check(provider: TwoStepCheckupProvider, token: string): Promise<boolean> {
    if (this.apiService == null) {
      throw new Error("The server can't be asked.");
    }
    const answer = (await this.apiService.send(
      "POST",
      "/keykeeper/two-step-checkup",
      { twoFactorProvider: provider, twoFactorToken: token },
      true,
      true,
    )) as { works?: unknown; Works?: unknown } | null;
    const works = answer?.works ?? answer?.Works;
    if (typeof works !== "boolean") {
      throw new Error("The server didn't say whether it works.");
    }
    return works;
  }

  /**
   * Asks once for a key without its answer: the server's "Two factor
   * required" refusal carries the check-up's own WebAuthn challenge, which is
   * what this returns (thrown by ApiService, caught here). Anything else is thrown.
   */
  async keyChallenge(): Promise<unknown> {
    if (this.apiService == null) {
      throw new Error("The server can't be asked.");
    }
    try {
      await this.apiService.send(
        "POST",
        "/keykeeper/two-step-checkup",
        { twoFactorProvider: TwoStepCheckupProvider.WebAuthn },
        true,
        true,
      );
    } catch (refusal) {
      return refusal;
    }
    throw new Error("The server didn't ask for the key.");
  }

  private async activeUserId(): Promise<UserId | null> {
    if (this.deps.accountService == null) {
      return null;
    }
    try {
      const account = await firstValueFrom(this.deps.accountService.activeAccount$);
      return account?.id ?? null;
    } catch {
      return null;
    }
  }

  private async readNotNowAt(userId: UserId | null): Promise<number | null> {
    if (userId == null || this.deps.stateProvider == null) {
      return null;
    }
    try {
      const value = await firstValueFrom(
        this.deps.stateProvider.getUser(userId, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT).state$,
      );
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }
}
