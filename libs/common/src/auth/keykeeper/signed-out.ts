// Keykeeper: what the sign-in page says after the server ended this device's
// session. Someone whose admin recovered their account had the web vault or the
// extension open, and read nothing at all: the sign-in page, and then their old
// master password didn't work. The server only says that the session ended, not
// why, so this says no more than that, and whom to ask when one of their
// companies could have set a new one (DESIGN.md, "Signed out by the server").

import { firstValueFrom, map, Observable } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { LogoutReason } from "@bitwarden/auth/common";
import { GlobalStateProvider, KEYKEEPER_SIGNED_OUT_DISK, KeyDefinition } from "@bitwarden/state";

import { OrganizationService } from "../../admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "../../admin-console/enums";
import { Organization } from "../../admin-console/models/domain/organization";
import { UserId } from "../../types/guid";

/** Whether one of their companies could have set a new master password. Never which. */
export type KeykeeperSignedOut = { companyCouldReset: boolean };

const SIGNED_OUT = new KeyDefinition<KeykeeperSignedOut | null>(
  KEYKEEPER_SIGNED_OUT_DISK,
  "signedOut",
  {
    deserializer: (raw) =>
      raw == null ? null : { companyCouldReset: raw.companyCouldReset === true },
  },
);

/**
 * The sign-outs that nobody here asked for: the server said so, or it refused
 * the session. The last one is a refused request, which is how a device that
 * was asleep finds out. It can also be a request someone may no longer make,
 * so the sentence doesn't say that the server ended the session.
 */
const BY_THE_SERVER: LogoutReason[] = [
  "logoutNotification",
  "sessionExpired",
  "invalidSecurityStamp",
  "invalidAccessToken",
];

/** A company they're in that has account recovery for them, so it can set a new master password. */
export function companyCouldReset(organizations: Organization[]): boolean {
  return organizations.some(
    (organization) =>
      organization.status === OrganizationUserStatusType.Confirmed &&
      organization.useResetPassword &&
      organization.resetPasswordEnrolled,
  );
}

/**
 * Keeps it for the sign-in page while the account's organizations are still
 * here, or lets go of what an earlier sign-out kept. Never stops the sign-out.
 */
export async function keepSignedOut(
  states: GlobalStateProvider,
  organizationService: OrganizationService,
  reason: LogoutReason | undefined,
  userId: UserId | undefined,
): Promise<void> {
  // The rest of a sign-out that already ran.
  if (userId == null) {
    return;
  }
  try {
    const theirs =
      reason != null && BY_THE_SERVER.includes(reason)
        ? await firstValueFrom(organizationService.organizations$(userId))
        : null;
    await states
      .get(SIGNED_OUT)
      .update(() => (theirs == null ? null : { companyCouldReset: companyCouldReset(theirs) }));
  } catch {
    // The sign-in page says nothing, as before.
  }
}

/** The message key for the sign-in page, or null when nothing is to be said. */
export function signedOutLine$(states: GlobalStateProvider): Observable<string | null> {
  return states.get(SIGNED_OUT).state$.pipe(
    map((kept) => {
      if (kept == null) {
        return null;
      }
      return kept.companyCouldReset ? "keykeeperSignedOutCompany" : "keykeeperSignedOut";
    }),
  );
}
