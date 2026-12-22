// Keykeeper: the account's devices signed in now, and signing one of them out
// (DESIGN.md, "Sign-in history and 'This wasn't me'", in the meta repo). The
// server lists every device that has a session, however long ago it signed
// in, by the identifier the Devices page knows it by.

import { ApiService } from "../../abstractions/api.service";

/** The identifiers of the account's devices that are signed in now. */
export async function keykeeperSignedInDevices(api: ApiService): Promise<Set<string>> {
  const r = await api.send("GET", "/keykeeper/sign-ins", null, true, true);
  const listed: unknown[] = Array.isArray(r?.signedIn) ? r.signedIn : [];
  const ids = listed
    .map((d: any) => d?.deviceIdentifier)
    .filter((id): id is string => typeof id === "string" && id !== "");
  return new Set(ids);
}

/**
 * Signs one of the account's devices out: its session ends, with whatever it
 * let in, and what it started to get back into the account is canceled.
 */
export async function keykeeperSignOutDevice(api: ApiService, identifier: string): Promise<void> {
  const path = `/keykeeper/sign-ins/${encodeURIComponent(identifier)}/sign-out`;
  await api.send("POST", path, null, true, true);
}
