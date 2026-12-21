// Keykeeper: logins an import sorted into Work or Personal can be moved to
// the person's other account for 7 days after the import, from the one place
// that shows both accounts (DESIGN.md, "Work and personal", "Fixing a sort").
// Each import marks what it sorted on the server of the account it went to,
// and moving one out of Work goes through that account's server, which logs it
// in the organization's event log and moves the item to the organization's
// trash.

import { firstValueFrom } from "rxjs";

import { ApiService } from "../../abstractions/api.service";
import { CipherId, UserId } from "../../types/guid";
import { CipherService } from "../abstractions/cipher.service";
import { CipherView } from "../models/view/cipher.view";

/** How long after an import its person may move a login it sorted. */
export const SORT_FIX_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many ids go in one request: the server takes at most 1,000. */
const MARK_AT_ONCE = 250;

/**
 * Marks the items an import sorted, on the server of the account they went to,
 * with when (now, or an earlier import's date for a moved one, whose 7 days go
 * on). Answers the ids the server marked: only the person's own Personal logins
 * and logins in their own folder count.
 */
export async function markSorted(
  api: ApiService,
  userId: UserId,
  ids: string[],
  sortedAt?: Date,
): Promise<string[]> {
  const all: string[] = [];
  for (let at = 0; at < ids.length; at += MARK_AT_ONCE) {
    const body: { ids: string[]; sortedAt?: string } = { ids: ids.slice(at, at + MARK_AT_ONCE) };
    if (sortedAt != null) {
      body.sortedAt = sortedAt.toISOString();
    }
    const response: { marked?: unknown } = await api.send(
      "POST",
      "/keykeeper/ciphers/sorted",
      body,
      userId,
      true,
    );
    const marked = Array.isArray(response?.marked) ? response.marked : [];
    all.push(...marked.filter((id): id is string => typeof id === "string"));
  }
  return all;
}

/**
 * Asks the work account's server to take an item the import sorted into Work
 * out of the organization, once its copy is saved in the personal account. The
 * server allows it only for its person, from their own folder, within 7 days,
 * and logs it in the organization's event log.
 */
export async function moveToPersonalOnServer(
  api: ApiService,
  userId: UserId,
  cipherId: string,
): Promise<void> {
  await api.send(
    "POST",
    `/keykeeper/ciphers/${encodeURIComponent(cipherId)}/move-to-personal`,
    null,
    userId,
    false,
  );
}

/**
 * Whether the opened item has everything its stored copy has: a passkey, field,
 * or earlier password that didn't open would be missing from a copy of it.
 */
export async function opensWhole(
  cipherService: CipherService,
  userId: UserId,
  cipher: CipherView,
): Promise<boolean> {
  if (cipher.decryptionFailure || cipher.partial) {
    return false;
  }
  const stored = (await firstValueFrom(cipherService.ciphers$(userId)))?.[cipher.id as CipherId];
  const count = (list: unknown[] | null | undefined) => list?.length ?? 0;
  return (
    count(stored?.login?.fido2Credentials) <= count(cipher.login?.fido2Credentials) &&
    count(stored?.fields) <= count(cipher.fields) &&
    count(stored?.passwordHistory) <= count(cipher.passwordHistory)
  );
}

/** Whether a login an import sorted at this time may still be moved to the other account. */
export function mayMoveSorted(sortedAt: Date | null | undefined, now: Date): boolean {
  if (sortedAt == null || isNaN(sortedAt.getTime())) {
    return false;
  }
  const age = now.getTime() - sortedAt.getTime();
  return age >= -DAY_MS && age < SORT_FIX_DAYS * DAY_MS;
}

/**
 * When an import sorted this item, as the account's stored copy says. Read from
 * the stored item rather than the decrypted one, which the SDK's decrypt path
 * leaves without it.
 */
export async function sortedAtOf(
  cipherService: CipherService,
  userId: UserId,
  cipherId: string,
): Promise<Date | null> {
  const stored = await firstValueFrom(cipherService.ciphers$(userId));
  const value = stored?.[cipherId as CipherId]?.keykeeperSortedAt;
  if (value == null) {
    return null;
  }
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}
