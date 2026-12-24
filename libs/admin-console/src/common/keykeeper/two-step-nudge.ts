// Keykeeper: the nudges about two-step login, shared by the web vault's vault
// page and the extension's popup: to set it up, for someone with none at
// all, to add a stronger method, for someone whose only second step is email
// codes, and, from 7 days after skipping two-step login at sign-up on this
// device, one line in place of the usual nudge until dismissed. See DESIGN.md,
// "A nudge for everyone else" and "Two-step login at sign-up (D47.2)".

import { firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import {
  fetchKeykeeperSecondStepConfig,
  secondStepWeekAfterText,
} from "@bitwarden/common/auth/keykeeper/second-step-config";
import { UserId } from "@bitwarden/common/types/guid";
import { KEYKEEPER_DISK, StateProvider, UserKeyDefinition } from "@bitwarden/state";

import { KeykeeperMspRequests } from "./msp-requests";
import { TwoStepNudgeKind } from "./msp-types";

/** Seven days after skipping two-step login at sign-up, the reminder line can show. */
export const KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * When this account skipped "Add a second step" at sign-up on this device
 * (epoch milliseconds), or null when not waiting on a skip here.
 */
export const KEYKEEPER_SECOND_STEP_SKIPPED_AT = new UserKeyDefinition<number | null>(
  KEYKEEPER_DISK,
  "secondStepSkippedAt",
  {
    deserializer: (value) => (typeof value === "number" && Number.isFinite(value) ? value : null),
    clearOn: [],
  },
);

/** Records on this device that `userId` skipped two-step login at sign-up at `at`. */
export async function rememberSecondStepSkip(
  stateProvider: StateProvider,
  userId: UserId,
  at: number = Date.now(),
): Promise<void> {
  await stateProvider.getUser(userId, KEYKEEPER_SECOND_STEP_SKIPPED_AT).update(() => at);
}

/** Forgets any remembered sign-up skip for `userId` on this device. */
export async function forgetSecondStepSkip(
  stateProvider: StateProvider,
  userId: UserId,
): Promise<void> {
  await stateProvider.getUser(userId, KEYKEEPER_SECOND_STEP_SKIPPED_AT).update(() => null);
}

export type TwoStepShownKind = TwoStepNudgeKind | "skippedWeek";

export type TwoStepNudgeSkipDeps = {
  stateProvider?: StateProvider | null;
  accountService?: Pick<AccountService, "activeAccount$"> | null;
  apiService?: Pick<ApiService, "send"> | null;
  now?: () => number;
};

/** What each nudge says, in the web vault, the extension, and the apps alike. */
export const TWO_STEP_NUDGE = {
  setUp: "Set it up",
  notNow: "Not now",
  words: {
    setUp: {
      title: "Add two-step login",
      text: "Your password is all that protects your account. Add a second step, such as an authenticator app, so a stolen password isn't enough.",
    },
    stronger: {
      title: "Add a stronger second step",
      text: "Codes by email are only as safe as your email account. An authenticator app or a security key is safer.",
    },
  },
} as const;

/**
 * Which nudge shows, if any, and "Not now". The server decides who sees
 * which (someone whom no rule covers, with no two-step login at all or with
 * email codes alone) and keeps the dismissal for the account, one for both,
 * so it's the same on every device. When this device remembers a sign-up skip
 * for the account, the usual nudge shows for the first 7 days, then for a week
 * the week-after line replaces the "setUp" nudge, until that week ends or "Not
 * now" forgets the skip on this device; the usual nudge goes on after it. Nothing
 * here ever throws or waits: a server that can't be asked shows nothing, and
 * a dismissal that can't be saved still hides it now.
 */
export class KeykeeperTwoStepNudge {
  private shown: TwoStepShownKind | null = null;
  private shownTitle: string | null = null;
  private shownText: string | null = null;
  private skippedUserId: UserId | null = null;
  private readonly now: () => number;

  constructor(
    private readonly requests: Pick<KeykeeperMspRequests, "twoStepNudge" | "dismissTwoStepNudge">,
    private readonly deps: TwoStepNudgeSkipDeps = {},
  ) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** The nudge showing, or null. */
  get nudge(): TwoStepShownKind | null {
    return this.shown;
  }

  get title(): string | null {
    return this.shownTitle;
  }

  get text(): string | null {
    return this.shownText;
  }

  get show(): boolean {
    return this.shown !== null;
  }

  /** Asks the server and checks any remembered sign-up skip on this device. */
  async load(): Promise<TwoStepShownKind | null> {
    const serverNudge = await this.requests.twoStepNudge();
    const userId = await this.activeUserId();
    const skippedAt = await this.readSkippedAt(userId);
    this.skippedUserId = null;

    if (skippedAt != null) {
      if (serverNudge === null) {
        return this.setShown(null, null, null);
      }
      if (serverNudge === "stronger") {
        // Email two-step login is now on, so the sign-up skip no longer applies.
        await this.clearSkippedAt(userId);
        return this.setShown(
          "stronger",
          TWO_STEP_NUDGE.words.stronger.title,
          TWO_STEP_NUDGE.words.stronger.text,
        );
      }
      const since = this.now() - skippedAt;
      if (since >= KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS * 2) {
        // That week is over: the usual nudge goes on as before.
        await this.clearSkippedAt(userId);
      } else if (since >= KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS) {
        // The week after the first week: the line in place of the usual nudge.
        const config = await fetchKeykeeperSecondStepConfig(this.deps.apiService);
        this.skippedUserId = userId;
        return this.setShown("skippedWeek", null, secondStepWeekAfterText(config));
      }
      // Before then, the usual nudge, as for anyone without a second step.
    }

    if (serverNudge === null) {
      return this.setShown(null, null, null);
    }
    return this.setShown(
      serverNudge,
      TWO_STEP_NUDGE.words[serverNudge].title,
      TWO_STEP_NUDGE.words[serverNudge].text,
    );
  }

  /**
   * "Not now": for the week-after line, forgets the skip on this device so the
   * usual nudge goes on after it as before; for the usual nudges, hides here at
   * once and for 90 days on every device once the server has it.
   */
  async notNow(): Promise<void> {
    const wasKind = this.shown;
    const skippedUser = this.skippedUserId;
    this.skippedUserId = null;
    this.setShown(null, null, null);

    if (wasKind === "skippedWeek") {
      const userId = skippedUser ?? (await this.activeUserId());
      await this.clearSkippedAt(userId);
      return;
    }

    try {
      await this.requests.dismissTwoStepNudge();
    } catch {
      // It shows again the next time the vault opens; nothing waits on it.
    }
  }

  private setShown(
    kind: TwoStepShownKind | null,
    title: string | null,
    text: string | null,
  ): TwoStepShownKind | null {
    this.shown = kind;
    this.shownTitle = title;
    this.shownText = text;
    return kind;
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

  private async readSkippedAt(userId: UserId | null): Promise<number | null> {
    if (userId == null || this.deps.stateProvider == null) {
      return null;
    }
    try {
      const value = await firstValueFrom(
        this.deps.stateProvider.getUser(userId, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
      );
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  private async clearSkippedAt(userId: UserId | null): Promise<void> {
    if (userId == null || this.deps.stateProvider == null) {
      return;
    }
    try {
      await forgetSecondStepSkip(this.deps.stateProvider, userId);
    } catch {
      // Kept on disk; tried again if needed.
    }
  }
}
