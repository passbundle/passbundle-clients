// Keykeeper: takes the account's last-used days to and from the server
// (DESIGN.md, "When a login was last used"). The server keeps one blob per
// account, encrypted with the account's user key, so it sees a blob change and
// never which items. After each sync, and a few seconds after a use that
// changed this device's map, it reads the server's copy, merges this device's
// into it (the later day per item, the earlier start), keeps the result here,
// and writes it back only when it differs from the server's copy. The first
// sync of an account that has none starts the counting. Saving it
// changes no item and makes no device sync. Modeled on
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
  skip,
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
import { CipherService } from "../abstractions/cipher.service";

import {
  dayOf,
  emptyLastUsed,
  isEmptyLastUsed,
  LastUsedDocument,
  lastUsedText,
  mergeLastUsed,
  normalizeLastUsed,
  pruneLastUsed,
  readLastUsed,
  sameLastUsed,
} from "./last-used";
import { KEYKEEPER_LAST_USED } from "./last-used-state";

const PATH = "/keykeeper/last-used";

/** How long after a use to save it, so several uses at once save once. */
export const LAST_USED_SAVE_AFTER_MS = 3000;

/** How long to wait for more syncs before reading the server's copy. */
export const LAST_USED_READ_AFTER_MS = 250;

export class KeykeeperLastUsedSync {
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
    private readonly saveAfterMs = LAST_USED_SAVE_AFTER_MS,
    private readonly readAfterMs = LAST_USED_READ_AFTER_MS,
    private readonly now: () => Date = () => new Date(),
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
   * While someone's unlocked: merge with the server's copy after each sync
   * and after a use here changed the map. One at a time, in order.
   */
  follow(userId: UserId): Observable<unknown> {
    const kept = this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED);
    let reachable = true;
    let following = true;
    // The map as the last merge left it here, so writing it doesn't count as a use.
    let settled: string | null = null;
    const live = () => {
      if (!following) {
        throw new Stopped();
      }
    };
    const read$ = this.syncService.lastSync$(userId).pipe(
      filter((date) => date != null),
      distinctUntilChanged((a, b) => a?.getTime() === b?.getTime()),
      debounceTime(this.readAfterMs),
      map(() => "sync" as const),
    );
    // Each sync merges anyway, so what's kept already waits for the first one.
    const used$ = kept.state$.pipe(
      skip(1),
      map((doc) => (doc == null ? "" : lastUsedText(doc))),
      distinctUntilChanged(),
      filter((text) => text !== "" && text !== settled),
      debounceTime(this.saveAfterMs),
      map(() => "sync" as const),
    );
    return merge(read$, used$).pipe(
      filter(() => reachable),
      concatMap(async () => {
        try {
          await this.sync(userId, live, (text) => (settled = text));
        } catch (e) {
          if (e instanceof Stopped) {
            return;
          }
          // A server without it, or one that isn't reachable now: the days
          // stay on this device, and go at a later sync.
          reachable = !isMissing(e);
          this.logService.warning(`Last-used days didn't sync: ${String(e)}`);
        }
      }),
      finalize(() => {
        following = false;
      }),
    );
  }

  /**
   * Reads the server's copy, merges this device's into it, keeps the result
   * here, and writes it back when it differs from the server's.
   */
  private async sync(
    userId: UserId,
    live: () => void,
    settle: (text: string) => void,
  ): Promise<void> {
    const key = await firstValueFrom(this.keyService.userKey$(userId));
    if (key == null) {
      return;
    }
    const response: { data?: string | null } | null = await this.apiService.send(
      "GET",
      PATH,
      null,
      true,
      true,
    );
    const today = dayOf(this.now());
    let remote: LastUsedDocument | null = null;
    if (response?.data != null) {
      try {
        remote = readLastUsed(
          await this.encryptService.decryptString(new EncString(response.data), key),
          today,
        );
      } catch {
        // Not something this account's key opens: this device's goes instead.
        remote = null;
      }
    }
    const inVault = await this.vaultIds(userId);
    live();
    let next: LastUsedDocument = emptyLastUsed();
    await this.stateProvider.getUser(userId, KEYKEEPER_LAST_USED).update(() => next, {
      shouldUpdate: (current) => {
        const here = normalizeLastUsed(current, today) ?? emptyLastUsed();
        next = pruneLastUsed(mergeLastUsed(remote ?? emptyLastUsed(), here), inVault, today);
        // Counting starts at the account's first sync with an app that keeps
        // it, as in our apps, used or not: from then on, a login never used
        // can be told from one added since.
        if (next.since == null) {
          next = { ...next, since: today };
        }
        settle(lastUsedText(next));
        return current == null ? !isEmptyLastUsed(next) : !sameLastUsed(current, next);
      },
    });
    if (isEmptyLastUsed(next) || (remote != null && sameLastUsed(remote, next))) {
      return;
    }
    const data = await this.encryptService.encryptString(lastUsedText(next), key);
    live();
    await this.apiService.send("PUT", PATH, { data: data.encryptedString }, true, true);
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
