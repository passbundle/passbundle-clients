// Keykeeper: what the sign-in page says after the server ended this device's
// session. Someone whose admin recovered their account had the web vault or the
// extension open, and read nothing at all: the sign-in page, and then their old
// master password didn't work. The server only says that the session ended, not
// why, so this says no more than that, and whom to ask when one of their
// companies could have set a new one (DESIGN.md, "Signed out by the server").
// Where it does say why (signed-out-heard.ts), the sign-in page says that:
// who requires two-step login, which they set up when they sign in again.

import { firstValueFrom, map, Observable } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { LogoutReason } from "@bitwarden/auth/common";
import { GlobalStateProvider, KEYKEEPER_SIGNED_OUT_DISK, KeyDefinition } from "@bitwarden/state";

import { OrganizationService } from "../../admin-console/abstractions/organization/organization.service.abstraction";
import { OrganizationUserStatusType } from "../../admin-console/enums";
import { Organization } from "../../admin-console/models/domain/organization";
import { UserId } from "../../types/guid";

import { keykeeperNamesIn, keykeeperTakeHeardSignOut } from "./signed-out-heard";

/**
 * Whether one of their companies could have set a new master password. Never
 * which. And who requires two-step login of them, when the server said so.
 */
export type KeykeeperSignedOut = { companyCouldReset: boolean; twoStepRequiredBy?: string[] };

/** A message key for the sign-in page, and the names it says. */
export type KeykeeperSignedOutLine = { key: string; names: string[] };

const SIGNED_OUT = new KeyDefinition<KeykeeperSignedOut | null>(
  KEYKEEPER_SIGNED_OUT_DISK,
  "signedOut",
  {
    deserializer: (raw) => {
      if (raw == null) {
        return null;
      }
      const names = keykeeperNamesIn(raw.twoStepRequiredBy);
      return { companyCouldReset: raw.companyCouldReset === true, ...(names && { twoStepRequiredBy: names }) };
    },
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
  const heard = keykeeperTakeHeardSignOut();
  // The rest of a sign-out that already ran.
  if (userId == null) {
    return;
  }
  const twoStepRequiredBy =
    reason === "logoutNotification" && heard?.userId === userId ? heard.twoStepRequiredBy : undefined;
  try {
    const theirs =
      reason != null && BY_THE_SERVER.includes(reason)
        ? await firstValueFrom(organizationService.organizations$(userId))
        : null;
    await states.get(SIGNED_OUT).update(() =>
      theirs == null
        ? null
        : {
            companyCouldReset: companyCouldReset(theirs),
            ...(twoStepRequiredBy && { twoStepRequiredBy }),
          },
    );
  } catch {
    // The sign-in page says nothing, as before.
  }
}

/** What the sign-in page says, or null when nothing is to be said. */
export function signedOutLine$(states: GlobalStateProvider): Observable<KeykeeperSignedOutLine | null> {
  return states.get(SIGNED_OUT).state$.pipe(
    map((kept) => {
      if (kept == null) {
        return null;
      }
      const names = kept.twoStepRequiredBy ?? [];
      if (names.length > 0) {
        return {
          key: names.length === 1 ? "keykeeperSignedOutTwoStep" : "keykeeperSignedOutTwoStepMany",
          names,
        };
      }
      return {
        key: kept.companyCouldReset ? "keykeeperSignedOutCompany" : "keykeeperSignedOut",
        names: [],
      };
    }),
  );
}
