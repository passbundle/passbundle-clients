// Keykeeper: what an emailed invitation is, asked of the server with the
// link's own signed token: from the server's operator, to make an account
// here and nothing more, or from an organization, to join it. Nothing else in
// the link decides it, since anyone can edit a link. See DESIGN.md, "An
// invitation from the server's operator", in the meta repo.

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { DirectOrganizationInvite } from "@bitwarden/common/auth/organization-invite";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

export type KeykeeperInvitation = {
  kind: "server" | "organization";
  /** The server's name, or the organization's. */
  from: string;
  email: string;
  organizationId: string;
  memberId: string;
  /** Whether the invited address has an account already. */
  hasAccount: boolean;
  /** What to sign in with, where the server takes only single sign-on. */
  signInWith: string | null;
  /** Whether its sign-up shows a personal account's recovery steps. */
  recoverySteps: boolean;
  /** Who in the organization could reset their master password, once they're let in. */
  resetBy: "owners" | "ownersAndAdmins" | null;
  /** Whether the organization keeps Strict on for them, so they can't make a recovery code. */
  strict: boolean;
};

export type KeykeeperInvitationAnswer =
  | { state: "waiting"; invitation: KeykeeperInvitation }
  /** The server turned it down: it ended, or was canceled. */
  | { state: "ended" }
  /** The server couldn't be asked. */
  | { state: "unknown" };

/** Upstream's limit for an account's name, which the server checks too. */
export const SIGN_UP_NAME_MAX = 50;

export async function askAboutInvitation(
  api: ApiService,
  token: string,
): Promise<KeykeeperInvitationAnswer> {
  let said: Partial<KeykeeperInvitation> | null;
  try {
    said = await api.send("POST", "/keykeeper/invitations/about", { token }, false, true);
  } catch (e: unknown) {
    return e instanceof ErrorResponse && e.statusCode === 400
      ? { state: "ended" }
      : { state: "unknown" };
  }
  if (
    said == null ||
    (said.kind !== "server" && said.kind !== "organization") ||
    typeof said.email !== "string" ||
    typeof said.organizationId !== "string" ||
    typeof said.memberId !== "string"
  ) {
    return { state: "unknown" };
  }
  return {
    state: "waiting",
    invitation: {
      kind: said.kind,
      from: said.from ?? "",
      email: said.email,
      organizationId: said.organizationId,
      memberId: said.memberId,
      hasAccount: said.hasAccount === true,
      signInWith: said.signInWith ?? null,
      recoverySteps: said.recoverySteps === true,
      resetBy:
        said.resetBy === "owners" || said.resetBy === "ownersAndAdmins" ? said.resetBy : null,
      strict: said.strict === true,
    },
  };
}

/**
 * The operator's invitation as the sign-up keeps and sends one: upstream's
 * direct invitation, with the ids the server signed.
 */
export function operatorInvite(
  invitation: KeykeeperInvitation,
  token: string,
): DirectOrganizationInvite {
  return new DirectOrganizationInvite({
    email: invitation.email,
    initOrganization: false,
    orgUserHasExistingUser: false,
    organizationId: invitation.organizationId,
    organizationName: invitation.from,
    organizationUserId: invitation.memberId,
    token,
  });
}

/**
 * What the end of a business member's sign-up says about forgetting their
 * master password: who could reset it, and from when, or that nobody could
 * and where to make a recovery code.
 */
export function ifForgottenLine(invitation: KeykeeperInvitation): {
  key: string;
  organization: string;
} {
  const organization = invitation.from;
  if (invitation.resetBy === "ownersAndAdmins") {
    return { key: "keykeeperIfForgottenOwnersAndAdmins", organization };
  }
  if (invitation.resetBy === "owners") {
    return { key: "keykeeperIfForgottenOwners", organization };
  }
  return {
    key: invitation.strict ? "keykeeperIfForgottenStrict" : "keykeeperIfForgottenNobody",
    organization,
  };
}
