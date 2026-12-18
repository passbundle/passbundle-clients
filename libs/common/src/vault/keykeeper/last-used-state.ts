// Keykeeper: the account's last-used days as this device keeps them (DESIGN.md,
// "When a login was last used"), as upstream keeps its own last-used times:
// in the device's storage, ids and days only. Every way to use a login notes
// it here (`noteKeykeeperUse`), in whichever part of the app it happens (the
// extension's popup and its background share it), and KeykeeperLastUsedSync
// takes it to and from the server, encrypted with the account's key.

import { map, Observable, of } from "rxjs";

import { CIPHERS_DISK_LOCAL, StateProvider, UserKeyDefinition } from "../../platform/state";
import { UserId } from "../../types/guid";

import { dayOf, LastUsedDocument, normalizeLastUsed, noteUse } from "./last-used";

/** The account's map on this device. Forgotten at sign-out, as the account's folder is in the apps. */
export const KEYKEEPER_LAST_USED = new UserKeyDefinition<LastUsedDocument | null>(
  CIPHERS_DISK_LOCAL,
  "keykeeperLastUsed",
  {
    deserializer: (value) => value as LastUsedDocument | null,
    clearOn: ["logout"],
  },
);

/**
 * Notes that the person used a login: filled it, signed in with its passkey,
 * copied its password or its one-time code, or opened its website from it.
 * Only its id and today's day are kept, on this device; nothing is sent about
 * it but the account's encrypted map. A second use the same day writes
 * nothing. Answers whether it changed anything.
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
  await stateProvider.getUser(userId as UserId, KEYKEEPER_LAST_USED).update(() => next, {
    shouldUpdate: (current) =>
      (next = noteUse(normalizeLastUsed(current, null), cipherId, today)) != null,
  });
  return next != null;
}

/** The account's map on this device, or nothing before its first use. */
export function keykeeperLastUsed$(
  stateProvider: StateProvider | null | undefined,
  userId: UserId | string | null | undefined,
): Observable<LastUsedDocument | null> {
  if (stateProvider == null || userId == null) {
    return of(null);
  }
  return stateProvider
    .getUser(userId as UserId, KEYKEEPER_LAST_USED)
    .state$.pipe(map((doc) => doc ?? null));
}
