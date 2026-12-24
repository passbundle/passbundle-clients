// Keykeeper: a new master password that couldn't be checked against known
// breaches is taken, and asked about again at the next unlock (DESIGN.md,
// "Master password rules (D47.3)", rule 5). When the service can't be reached
// within 10 seconds as it's set, the account is marked unchecked on this
// device; the next sign-in or unlock with the master password asks again,
// and once the service answers the mark goes. A match there leaves a notice
// for the vault: "Your master password is in a list of leaked passwords.
// Change it." (libs/angular, KeykeeperMasterPasswordLeakedNoticeService).
// Nothing about the password itself is kept: only the marks.
//
// What's kept is for one master password at a time: each one saved here
// starts a new revision (`committed`), only once the server has it, and an
// answer or a dismissal applies only to the revision it was for, so an old
// check never clears or flags a newer password. A new account's mark waits by
// its server and email until it's signed in to here (`newAccountUnchecked`),
// so a first sign-in that doesn't go through loses nothing: it's in memory at
// once, and written to the disk behind it, so a write that fails or waits
// never holds up the sign-in, and is tried again at the next.

import { firstValueFrom, map, Observable } from "rxjs";

import {
  KEYKEEPER_MASTER_PASSWORD_DISK,
  KeyDefinition,
  StateProvider,
  UserKeyDefinition,
} from "@bitwarden/state";

import { AuditService } from "../../abstractions/audit.service";
import { AccountService } from "../../auth/abstractions/account.service";
import { EnvironmentService } from "../../platform/abstractions/environment.service";
import { Utils } from "../../platform/misc/utils";
import { UserId } from "../../types/guid";

/** What this device keeps about an account's master password's breach check. */
export type MasterPasswordCheck = {
  /** Set on this device and not checked yet: the service couldn't be reached. */
  unchecked: boolean;
  /** A check at an unlock found it in a list of leaked passwords, not said yet. */
  leaked: boolean;
  /** Which master password saved here this is about (`committed`). */
  revision: string | null;
};

export const KEYKEEPER_MASTER_PASSWORD_CHECK = new UserKeyDefinition<MasterPasswordCheck>(
  KEYKEEPER_MASTER_PASSWORD_DISK,
  "check",
  {
    deserializer: (value) => ({
      unchecked: value?.unchecked === true,
      leaked: value?.leaked === true,
      revision: typeof value?.revision === "string" ? value.revision : null,
    }),
    // A sign-in is the next unlock too, so signing out keeps it.
    clearOn: [],
  },
);

/**
 * New accounts made on this device whose master password couldn't be
 * checked, by server and email, until each is signed in to here.
 */
export const KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS = new KeyDefinition<string[]>(
  KEYKEEPER_MASTER_PASSWORD_DISK,
  "newAccounts",
  {
    deserializer: (value) =>
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
        : [],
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
  | "unreachable"
  /** Answered, but a newer master password was saved meanwhile: let go. */
  | "superseded";

export class KeykeeperMasterPasswordRecheck {
  /** New accounts' entries this run knows, until a sign-in takes them over. */
  private readonly newAccountsHere = new Set<string>();
  /** Entries to add to, and take out of, the disk's list, until it takes them. */
  private readonly toAdd = new Set<string>();
  private readonly toRemove = new Set<string>();
  /** Each `newAccountUnchecked` until its entry is in memory. */
  private knowing: Promise<void>[] = [];

  constructor(
    private readonly stateProvider: StateProvider,
    private readonly auditService: AuditService,
    private readonly accountService?: AccountService,
    private readonly environmentService?: EnvironmentService,
  ) {}

  private state(userId: UserId) {
    return this.stateProvider.getUser(userId, KEYKEEPER_MASTER_PASSWORD_CHECK);
  }

  private newAccounts() {
    return this.stateProvider.getGlobal(KEYKEEPER_MASTER_PASSWORD_NEW_ACCOUNTS);
  }

  /**
   * A master password was saved for this account, once the server has it:
   * a new revision, asked about at the next unlock when the check couldn't be
   * made (`unchecked`). Whatever was kept for an earlier one goes, a notice
   * about it included.
   */
  async committed(userId: UserId, unchecked: boolean): Promise<void> {
    await this.state(userId).update(() => ({
      unchecked,
      leaked: false,
      revision: Utils.newGuid(),
    }));
  }

  /**
   * A new account the server has, whose master password couldn't be
   * checked: its first sign-in here with it takes this over (`recheck`). Kept
   * in memory before anything is written, and never rejects: the disk's copy
   * follows, and a write that fails is tried again later, so the sign-in
   * that comes next never waits on it.
   */
  newAccountUnchecked(email: string): Promise<void> {
    let known!: () => void;
    this.knowing.push(new Promise<void>((resolve) => (known = resolve)));
    return (async () => {
      try {
        const entry = await this.newAccountEntry(email);
        this.newAccountsHere.add(entry);
        this.toRemove.delete(entry);
        this.toAdd.add(entry);
      } catch {
        // No server to say it for: nothing to keep.
      } finally {
        known();
      }
      await this.saveNewAccounts();
    })();
  }

  /** Writes what the disk's list is still owed. Never rejects. */
  private async saveNewAccounts(): Promise<void> {
    if (this.toAdd.size === 0 && this.toRemove.size === 0) {
      return;
    }
    const adding = [...this.toAdd];
    const removing = [...this.toRemove];
    try {
      await this.newAccounts().update((list) => [
        ...(list ?? []).filter((e) => !removing.includes(e) && !adding.includes(e)),
        ...adding,
      ]);
      adding.forEach((e) => this.toAdd.delete(e));
      removing.forEach((e) => this.toRemove.delete(e));
    } catch {
      // Kept here; written at the next try.
    }
  }

  /** The server signed in to, as its API's address, and the email, in lowercase. */
  private async newAccountEntry(email: string): Promise<string> {
    const environment =
      this.environmentService == null
        ? null
        : await firstValueFrom(this.environmentService.environment$);
    return `${environment?.getApiUrl() ?? ""}|${email.trim().toLowerCase()}`;
  }

  /**
   * A new account's mark, waiting for this account, becomes its own: only
   * while the account's check is still at `revision`, the one read before
   * this began, so a password saved meanwhile is never marked with an older
   * one's. Its new check, or null when there was nothing to take over.
   */
  private async takeOverNewAccount(
    userId: UserId,
    revision: string | null,
  ): Promise<MasterPasswordCheck | null> {
    const knowing = this.knowing;
    this.knowing = [];
    await Promise.all(knowing);
    await this.saveNewAccounts();
    if (this.accountService == null) {
      return null;
    }
    const accounts = await firstValueFrom(this.accountService.accounts$);
    const email = accounts[userId]?.email;
    if (email == null || email === "") {
      return null;
    }
    const entry = await this.newAccountEntry(email);
    let onDisk: string[] = [];
    try {
      onDisk = (await firstValueFrom(this.newAccounts().state$)) ?? [];
    } catch {
      onDisk = [];
    }
    if (!this.newAccountsHere.has(entry) && !onDisk.includes(entry)) {
      return null;
    }
    let taken: MasterPasswordCheck | null = null;
    await this.state(userId).update(
      () => (taken = { unchecked: true, leaked: false, revision: Utils.newGuid() }),
      { shouldUpdate: (now) => (now?.revision ?? null) === revision },
    );
    // Taken over, or a newer password was saved meanwhile: either way it's done.
    this.newAccountsHere.delete(entry);
    this.toAdd.delete(entry);
    this.toRemove.add(entry);
    await this.saveNewAccounts();
    return taken;
  }

  /**
   * After a sign-in or an unlock (`masterPassword` null when it wasn't with
   * the master password): a new account's mark is taken over first, then the
   * master password is asked about, only when it's still unchecked. The
   * answer applies only to the revision it was asked for. Never throws, so an
   * unlock never waits on it or fails for it.
   */
  async recheck(
    userId: UserId,
    masterPassword: string | null,
  ): Promise<MasterPasswordRecheckOutcome> {
    try {
      // The revision first, before any wait: what's asked below is about it.
      const before = await firstValueFrom(this.state(userId).state$);
      const taken = await this.takeOverNewAccount(userId, before?.revision ?? null);
      const check = taken ?? before;
      if (check?.unchecked !== true || masterPassword == null || masterPassword === "") {
        return "nothing";
      }
      const revision = check.revision;
      let seen: number;
      try {
        seen = await this.auditService.passwordLeaked(masterPassword);
      } catch {
        // Offline, blocked, too slow, or an answer that isn't the service's.
        return "unreachable";
      }
      const leaked = seen > 0;
      let applied = false;
      await this.state(userId).update(
        () => {
          applied = true;
          return { unchecked: false, leaked, revision };
        },
        { shouldUpdate: (now) => now?.unchecked === true && now?.revision === revision },
      );
      if (!applied) {
        return "superseded";
      }
      return leaked ? "leaked" : "clean";
    } catch {
      return "unreachable";
    }
  }

  /** Whether the vault has the notice to show. */
  leaked$(userId: UserId): Observable<boolean> {
    return this.state(userId).state$.pipe(map((check) => check?.leaked === true));
  }

  /** The revision whose notice waits, or undefined when none does. */
  leakedRevision$(userId: UserId): Observable<string | null | undefined> {
    return this.state(userId).state$.pipe(
      map((check) => (check?.leaked === true ? check.revision : undefined)),
    );
  }

  /** The notice for `revision` was shown: a newer password's isn't put away with it. */
  async clearLeaked(userId: UserId, revision: string | null): Promise<void> {
    await this.state(userId).update(
      (check) => ({
        unchecked: check?.unchecked === true,
        leaked: false,
        revision: check?.revision ?? null,
      }),
      { shouldUpdate: (check) => check?.leaked === true && check.revision === revision },
    );
  }
}
