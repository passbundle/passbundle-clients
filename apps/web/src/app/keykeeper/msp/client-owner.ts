import { parseInvitees } from "../../admin-console/organizations/members/components/member-dialog/validators/keykeeper-invitees";

import { MspClient } from "./msp-api.service";

/**
 * Keykeeper: a client's own owners in the MSP console (DESIGN.md, "Every
 * client names one of its own people as an owner"). Where plans are
 * enforced, 30 days after the MSP's plan ends only a client's own owners can
 * open its items, so every client names one when it's added, and the console
 * says who they are, or that a client has none.
 */

/** The line under a client's name: its own owners, or that it has none. Null where the server doesn't say. */
export function clientOwnerLine(
  client: Pick<MspClient, "ownOwners">,
): { text: string; missing: boolean } | null {
  const owners = client.ownOwners;
  if (owners == null) {
    return null;
  }
  if (owners.length === 0) {
    return {
      text: "No owner of its own. Invite one as an owner on its Members page: if your plan ends, only a client's own owners can open its items.",
      missing: true,
    };
  }
  const named = owners.map((owner) => (owner.joined ? owner.email : `${owner.email} (invited)`));
  return {
    text: `${owners.length === 1 ? "Its own owner" : "Its own owners"}: ${named.join(", ")}`,
    missing: false,
  };
}

/**
 * What's wrong with the owner typed in Add client, if anything: needed where
 * the server says so, and an email address when given. The server checks
 * again, and refuses one of the MSP's own staff.
 */
export function clientOwnerProblem(
  owner: string | null | undefined,
  required: boolean,
): string | null {
  if ((owner ?? "").trim() === "") {
    return required ? "Name one of the client's own people as its owner." : null;
  }
  const parsed = parseInvitees(owner);
  if (parsed.problem != null) {
    return parsed.problem;
  }
  if (parsed.people.length > 1) {
    return "Name one person as the client's owner.";
  }
  const email = parsed.people[0]?.email ?? "";
  return /^[^@\s]+@[^@\s]+$/.test(email) ? null : "That isn't an email address.";
}

/**
 * Keykeeper: the owner typed in Add client, as a name and an email ("Dana
 * Ruiz, dana@acme.com") or an email alone, for the server to invite with
 * the name filled in (DESIGN.md, "Joining without typing or clicking
 * (D60)"). Null when none was typed; check it with `clientOwnerProblem` first.
 */
export function clientOwner(
  owner: string | null | undefined,
): { email: string; name?: string } | null {
  if ((owner ?? "").trim() === "") {
    return null;
  }
  return parseInvitees(owner).people[0] ?? null;
}
