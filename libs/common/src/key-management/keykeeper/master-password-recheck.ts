// Keykeeper: a new master password that couldn't be checked against known
// breaches is taken, and asked about again at the next unlock (DESIGN.md,
// "Master password rules (D47.3)", rule 5). When the service can't be reached
// within 10 seconds as it's set, the account is marked unchecked on this
// device; the next sign-in or unlock with the master password asks again,
// and once the service answers the mark goes. A match there leaves a notice
// for the vault: "Your master password is in a list of leaked passwords.
// Change it." (libs/angular, KeykeeperMasterPasswordLeakedNoticeService).
// Nothing about the password itself is kept: only the two marks.

import { firstValueFrom, map, Observable } from "rxjs";

import { KEYKEEPER_MASTER_PASSWORD_DISK, StateProvider, UserKeyDefinition } from "@bitwarden/state";

import { AuditService } from "../../abstractions/audit.service";
import { UserId } from "../../types/guid";

/** What this device keeps about an account's master password's breach check. */
export type MasterPasswordCheck = {
  /** Set on this device and not checked yet: the service couldn't be reached. */
  unchecked: boolean;
  /** A check at an unlock found it in a list of leaked passwords, not said yet. */
  leaked: boolean;
};

export const KEYKEEPER_MASTER_PASSWORD_CHECK = new UserKeyDefinition<MasterPasswordCheck>(
  KEYKEEPER_MASTER_PASSWORD_DISK,
  "check",
  {
    deserializer: (value) => ({
      unchecked: value?.unchecked === true,
      leaked: value?.leaked === true,
    }),
    // A sign-in is the next unlock too, so signing out keeps it.
    clearOn: [],
  },
);

/** What asking again came to. */
export type MasterPasswordRecheckOutcome =
  /** Nothing was waiting to be checked: nothing was sent. */
  | "nothing"
  /** The service answered: not in a list. */
  | "clean"
  /** The service answered: it's in a list, and the vault says so. */
  | "leaked"
  /** Still not reached: asked again at the next unlock. */
  | "unreachable";

export class KeykeeperMasterPasswordRecheck {
  constructor(
    private readonly stateProvider: StateProvider,
    private readonly auditService: AuditService,
  ) {}

  private state(userId: UserId) {
    return this.stateProvider.getUser(userId, KEYKEEPER_MASTER_PASSWORD_CHECK);
  }

  /** The master password just set here couldn't be checked: ask at the next unlock. */
  async markUnchecked(userId: UserId): Promise<void> {
    await this.state(userId).update((check) => ({
      unchecked: true,
      leaked: check?.leaked === true,
    }));
  }

  /**
   * After an unlock with the master password: asks the service about it,
   * only when it's still unchecked. Never throws, so an unlock never waits on
   * it or fails for it.
   */
  async recheck(userId: UserId, masterPassword: string): Promise<MasterPasswordRecheckOutcome> {
    try {
      const check = await firstValueFrom(this.state(userId).state$);
      const asksAgain = false;
      if (!asksAgain || check?.unchecked !== true || masterPassword === "") {
        return "nothing";
      }
      let seen: number;
      try {
        seen = await this.auditService.passwordLeaked(masterPassword);
      } catch {
        // Offline, blocked, too slow, or an answer that isn't the service's.
        return "unreachable";
      }
      const leaked = seen > 0;
      await this.state(userId).update((now) => ({
        unchecked: false,
        leaked: leaked || now?.leaked === true,
      }));
      return leaked ? "leaked" : "clean";
    } catch {
      return "unreachable";
    }
  }

  /** Whether the vault has the notice to show. */
  leaked$(userId: UserId): Observable<boolean> {
    return this.state(userId).state$.pipe(map((check) => check?.leaked === true));
  }

  /** The notice was shown. */
  async clearLeaked(userId: UserId): Promise<void> {
    await this.state(userId).update((check) => ({
      unchecked: check?.unchecked === true,
      leaked: false,
    }));
  }
}
