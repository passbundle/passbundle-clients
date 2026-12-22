// Keykeeper: takes the account's last-used days to and from the server
// (DESIGN.md, "When a login was last used"). The server keeps one blob per
// account, encrypted with the account's user key, so it sees a blob change and
// never which items; it's padded to whole 4 KB first, so it can't tell how many
// either. While the account is unlocked: what this device keeps encrypted is
// read into memory once, every change to it in memory goes back to disk,
// encrypted, at once, and with each sync and before the account locks, it
// reads the server's copy, merges this device's into it (the later day per
// item, the earlier start), keeps the result, and writes it back only when it
// differs from the server's copy. Nothing goes to the server when a login is
// used. The first sync of an account that has none starts the counting.
// Saving it changes no item and makes no device sync. Modeled on
// KeykeeperGeneratorSettingsSync, much simpler: merging needs no numbering.

import {
  concatMap,
  debounceTime,
  distinctUntilChanged,
  EMPTY,
  filter,
  finalize,
  firstValueFrom,
  map,
  merge,
  Observable,
  of,
  Subject,
  Subscription,
  switchMap,
} from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, EncString } from "@bitwarden/legacy-crypto";

import { ApiService } from "../../abstractions/api.service";
import { AccountService } from "../../auth/abstractions/account.service";
import { AuthService } from "../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../auth/enums/authentication-status";
import { getOptionalUserId } from "../../auth/services/account.service";
import { LogService } from "../../platform/abstractions/log.service";
import { StateProvider } from "../../platform/state";
import { SyncService } from "../../platform/sync";
import { UserId } from "../../types/guid";
import { UserKey } from "../../types/key";
import { CipherService } from "../abstractions/cipher.service";

import {
  dayOf,
  emptyLastUsed,
  LAST_USED_MAX_ENCRYPTED,
  LastUsedDocument,
  lastUsedPaddedText,
  lastUsedText,
  mergeLastUsed,
  normalizeLastUsed,
  pruneLastUsed,
  readLastUsed,
  sameLastUsed,
} from "./last-used";
import { KEYKEEPER_LAST_USED, KEYKEEPER_LAST_USED_OPEN } from "./last-used-state";

const PATH = "/keykeeper/last-used";

/** How long to wait for more syncs before reading the server's copy. */
export const LAST_USED_READ_AFTER_MS = 250;

/** The longest a lock waits for the days to reach the server. */
export const LAST_USED_LOCK_WAIT_MS = 3000;

/** What's waiting to be done for the account, one at a time, in order. */
type Job = { kind: "seal" | "sync"; done?: () => void };

export class KeykeeperLastUsedSync {
  /** For each account followed now: send its days and wait. */
  private readonly sendNow = new Map<UserId, () => Promise<void>>();

  constructor(
    private readonly apiService: ApiService,
    private readonly accountService: AccountService,
    private readonly authService: AuthService,
    private readonly syncService: SyncService,
    private readonly keyService: KeyService,
    private readonly encryptService: EncryptService,
    private readonly stateProvider: StateProvider,
    private readonly cipherService: CipherService,
    private readonly logService: LogService,
    private readonly readAfterMs = LAST_USED_READ_AFTER_MS,
    private readonly now: () => Date = () => new Date(),
    private readonly lockWaitMs = LAST_USED_LOCK_WAIT_MS,
  ) {}

  /** Follows whoever is signed in and unlocked. */
  start(): Subscription {
    return this.accountService.activeAccount$
      .pipe(
        getOptionalUserId,
        switchMap((userId) =>
          userId == null
            ? of(null)
            : this.authService
                .authStatusFor$(userId)
                .pipe(map((status) => (status === AuthenticationStatus.Unlocked ? userId : null))),
        ),
        distinctUntilChanged(),
        switchMap((userId) => (userId == null ? EMPTY : this.follow(userId))),
      )
      .subscribe();
  }

  /**
   * Before the account locks (LockService.registerBeforeLockAction): its
   * days go to the server while its key is still here, for at most
   * `LAST_USED_LOCK_WAIT_MS`. They're already on disk, encrypted, either way.
   */
  async beforeLock(userId: UserId): Promise<void> {
    const send = this.sendNow.get(userId);
    if (send == null) {
      return;
    }
    let waited: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      send(),
      new Promise<void>((resolve) => (waited = setTimeout(resolve, this.lockWaitMs))),
    ]);
    clearTimeout(waited);
  }

  /**
   * While someone's unlocked: read what's kept on disk into memory, write
   * each change in memory back to disk, and merge with the server's copy
   * after each sync and before a lock. One at a time, in order.
   */
  follow(userId: UserId): Observable<unknown> {
    const open = this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED_OPEN);
    let reachable = true;
    let following = true;
    // Whether what's on disk was read into memory, so writing memory to disk loses nothing.
    let opened = false;
    // The text last encrypted to disk, so the same map isn't encrypted again.
    const sealed = { text: null as string | null };
    const live = () => {
      if (!following) {
        throw new Stopped();
      }
    };
    const asked = new Subject<Job>();
    const send = () => new Promise<void>((resolve) => asked.next({ kind: "sync", done: resolve }));
    this.sendNow.set(userId, send);
    const read$ = this.syncService.lastSync$(userId).pipe(
      filter((date) => date != null),
      distinctUntilChanged((a, b) => a?.getTime() === b?.getTime()),
      debounceTime(this.readAfterMs),
      map((): Job => ({ kind: "sync" })),
    );
    const changed$ = open.state$.pipe(
      map((doc) => (doc == null ? "" : lastUsedText(doc))),
      distinctUntilChanged(),
      filter((text) => text !== ""),
      map((): Job => ({ kind: "seal" })),
    );
    // What's on disk is read into memory first thing.
    return merge(of<Job>({ kind: "seal" }), changed$, read$, asked).pipe(
      concatMap(async (job) => {
        try {
          const key = await firstValueFrom(this.keyService.userKey$(userId));
          if (key == null) {
            return;
          }
          if (!opened) {
            await this.open(userId, key, live, sealed);
            opened = true;
          }
          if (job.kind === "seal" || !reachable) {
            await this.seal(userId, key, live, sealed);
          } else {
            await this.sync(userId, key, live, sealed);
          }
        } catch (e) {
          if (e instanceof Stopped) {
            return;
          }
          // A server without it, or one that isn't reachable now: the days
          // stay on this device, and go at a later sync.
          reachable = !isMissing(e);
          this.logService.warning(`Last-used days didn't sync: ${String(e)}`);
        } finally {
          job.done?.();
        }
      }),
      finalize(() => {
        following = false;
        if (this.sendNow.get(userId) === send) {
          this.sendNow.delete(userId);
        }
      }),
    );
  }

  /** Reads what this device keeps on disk into memory, merged with any use noted there meanwhile. */
  private async open(
    userId: UserId,
    key: UserKey,
    live: () => void,
    sealed: { text: string | null },
  ): Promise<void> {
    const today = dayOf(this.now());
    const text = await firstValueFrom(
      this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED).state$,
    );
    const kept = text == null ? null : await this.opened(text, key, today);
    live();
    if (kept == null) {
      return;
    }
    sealed.text = lastUsedPaddedText(kept);
    let next: LastUsedDocument = kept;
    await this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED_OPEN).update(() => next, {
      shouldUpdate: (current) => {
        const here = normalizeLastUsed(current, today);
        next = here == null ? kept : mergeLastUsed(kept, here);
        return here == null || !sameLastUsed(here, next);
      },
    });
  }

  /** Writes the map in memory to disk, encrypted, unless it's what's there already. */
  private async seal(
    userId: UserId,
    key: UserKey,
    live: () => void,
    sealed: { text: string | null },
  ): Promise<void> {
    const doc = await firstValueFrom(
      this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED_OPEN).state$,
    );
    if (doc == null) {
      return;
    }
    // Never past what the server takes, so what's kept can always be sent.
    const fitted = pruneLastUsed(doc, null, dayOf(this.now()));
    await this.keep(userId, fitted, key, live, sealed);
  }

  /**
   * Reads the server's copy, merges this device's into it, keeps the result
   * here, and writes it back when it differs from the server's.
   */
  private async sync(
    userId: UserId,
    key: UserKey,
    live: () => void,
    sealed: { text: string | null },
  ): Promise<void> {
    const response: { data?: string | null } | null = await this.apiService.send(
      "GET",
      PATH,
      null,
      true,
      true,
    );
    const today = dayOf(this.now());
    const theirs = response?.data ?? null;
    // Not something this account's key opens: this device's goes instead.
    const remote = theirs == null ? null : await this.opened(theirs, key, today);
    const inVault = await this.vaultIds(userId);
    live();
    let next: LastUsedDocument = emptyLastUsed();
    await this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED_OPEN).update(() => next, {
      shouldUpdate: (current) => {
        const here = normalizeLastUsed(current, today) ?? emptyLastUsed();
        next = pruneLastUsed(mergeLastUsed(remote ?? emptyLastUsed(), here), inVault, today);
        // Counting starts at the account's first sync with an app that keeps
        // it, as in our apps, used or not: from then on, a login never used
        // can be told from one added since.
        if (next.since == null) {
          next = { ...next, since: today };
        }
        return current == null || !sameLastUsed(here, next);
      },
    });
    if (theirs != null && remote != null && sameLastUsed(remote, next)) {
      // The server's copy is this device's: kept here as the server keeps it.
      await this.keepSealed(userId, theirs, lastUsedPaddedText(next), live, sealed);
      return;
    }
    const data = await this.keep(userId, next, key, live, sealed);
    if (data != null) {
      await this.apiService.send("PUT", PATH, { data }, true, true);
    }
  }

  /**
   * Encrypts the map, padded, and keeps it on disk; answers the ciphertext,
   * or null when it's past what the server takes, which is kept nowhere.
   */
  private async keep(
    userId: UserId,
    doc: LastUsedDocument,
    key: UserKey,
    live: () => void,
    sealed: { text: string | null },
  ): Promise<string | null> {
    const text = lastUsedPaddedText(doc);
    if (text === sealed.text) {
      return await firstValueFrom(this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED).state$);
    }
    const data = (await this.encryptService.encryptString(text, key)).encryptedString;
    if (data == null || data.length > LAST_USED_MAX_ENCRYPTED) {
      this.logService.warning("Last-used days past what the server keeps weren't kept.");
      return null;
    }
    await this.keepSealed(userId, data, text, live, sealed);
    return data;
  }

  private async keepSealed(
    userId: UserId,
    data: string,
    text: string,
    live: () => void,
    sealed: { text: string | null },
  ): Promise<void> {
    live();
    await this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED).update(() => data, {
      shouldUpdate: (current) => current !== data,
    });
    sealed.text = text;
  }

  /** The map in a ciphertext, or nothing if this key doesn't open it or it isn't one. */
  private async opened(
    data: string,
    key: UserKey,
    today: string,
  ): Promise<LastUsedDocument | null> {
    try {
      return readLastUsed(await this.encryptService.decryptString(new EncString(data), key), today);
    } catch {
      return null;
    }
  }

  /** The items the account's last sync had, or nothing before its first sync. */
  private async vaultIds(userId: UserId): Promise<Set<string> | null> {
    const lastSync = await firstValueFrom(this.syncService.lastSync$(userId));
    if (lastSync == null) {
      return null;
    }
    const ciphers = await firstValueFrom(this.cipherService.ciphers$(userId));
    return new Set(Object.keys(ciphers ?? {}));
  }
}

/** Thrown in work that outlived the following it was for. */
class Stopped extends Error {}

/** The server doesn't keep last-used days (an older or other server). */
function isMissing(e: unknown): boolean {
  const status = (e as { statusCode?: number })?.statusCode;
  return status === 404 || status === 405;
}
