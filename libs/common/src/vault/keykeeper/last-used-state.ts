// Keykeeper: the account's last-used days as this device keeps them (DESIGN.md,
// "When a login was last used"). On disk, only the same ciphertext the server
// keeps: the document padded and encrypted with the account's key
// (`KEYKEEPER_LAST_USED`). Readable, only in memory while the account is
// unlocked (`KEYKEEPER_LAST_USED_OPEN`), forgotten at lock and sign-out. Every
// way to use a login notes it in memory (`noteKeykeeperUse`), in whichever part
// of the app it happens (the extension's popup and its background share it),
// and KeykeeperLastUsedSync encrypts it to disk at once, and takes it to and
// from the server with each sync and at lock.

import { map, Observable, of } from "rxjs";

import {
  CIPHERS_DISK_LOCAL,
  CIPHERS_MEMORY,
  StateProvider,
  UserKeyDefinition,
} from "../../platform/state";
import { UserId } from "../../types/guid";

import { dayOf, LastUsedDocument, normalizeLastUsed, noteUse } from "./last-used";

/**
 * The account's map on this device, encrypted with its key: the text of an
 * EncString, as the server keeps it. Forgotten at sign-out, as the account's
 * folder is in the apps. Anything else found here (a map kept readable by an
 * earlier version) reads as nothing.
 */
export const KEYKEEPER_LAST_USED = new UserKeyDefinition<string | null>(
  CIPHERS_DISK_LOCAL,
  "keykeeperLastUsed",
  {
    deserializer: (value) => (typeof value === "string" ? value : null),
    clearOn: ["logout"],
  },
);

/** The account's map, readable: in memory only, while it's unlocked. */
export const KEYKEEPER_LAST_USED_OPEN = new UserKeyDefinition<LastUsedDocument | null>(
  CIPHERS_MEMORY,
  "keykeeperLastUsedOpen",
  {
    deserializer: (value) => value as LastUsedDocument | null,
    clearOn: ["lock", "logout"],
  },
);

/**
 * Notes that the person used a login: filled it, signed in with its passkey,
 * copied its password or its one-time code, or opened its website from it.
 * Only its id and today's day are kept, in memory, and on disk only
 * encrypted; nothing is sent about it but the account's encrypted map. A
 * second use the same day writes nothing. Answers whether it changed
 * anything.
 */
export async function noteKeykeeperUse(
  stateProvider: StateProvider | null | undefined,
  userId: UserId | string | null | undefined,
  cipherId: string | null | undefined,
  now: Date = new Date(),
): Promise<boolean> {
  if (stateProvider == null || userId == null || cipherId == null || cipherId === "") {
    return false;
  }
  const today = dayOf(now);
  let next: LastUsedDocument | null = null;
  await stateProvider.getUser(userId as UserId, KEYKEEPER_LAST_USED_OPEN).update(() => next, {
    shouldUpdate: (current) =>
      (next = noteUse(normalizeLastUsed(current, null), cipherId, today)) != null,
  });
  return next != null;
}

/** The account's map on this device, while it's unlocked; nothing before its first use. */
export function keykeeperLastUsed$(
  stateProvider: StateProvider | null | undefined,
  userId: UserId | string | null | undefined,
): Observable<LastUsedDocument | null> {
  if (stateProvider == null || userId == null) {
    return of(null);
  }
  return stateProvider
    .getUser(userId as UserId, KEYKEEPER_LAST_USED_OPEN)
    .state$.pipe(map((doc) => doc ?? null));
}
