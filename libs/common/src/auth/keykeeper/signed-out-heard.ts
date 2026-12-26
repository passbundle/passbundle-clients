// Keykeeper: why the server signed this device out, when its sign-out notice
// says, kept until the sign-out it starts keeps it for the sign-in page
// (signed-out.ts; DESIGN.md, "Signed out by the server"). The server sends its
// own fields for it, not upstream's Reason, whose values skip the sign-out.

import { UserId } from "../../types/guid";

/** Names as the server sends them, or undefined when they aren't. */
export function keykeeperNamesIn(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const names = value.filter((name): name is string => typeof name === "string" && name !== "");
  return names.length === value.length ? names : undefined;
}

let heard: { userId: UserId; twoStepRequiredBy: string[] } | null = null;

/**
 * The server's sign-out notice, just before the sign-out it starts. Only a
 * reason this knows counts: "setUpTwoStep", with who requires two-step login.
 * Any other, or none, is a sign-out like any other.
 */
export function keykeeperHeardSignOut(userId: UserId, reason: unknown, requiredBy: unknown): void {
  const names = reason === "setUpTwoStep" ? keykeeperNamesIn(requiredBy) : undefined;
  heard = names == null ? null : { userId, twoStepRequiredBy: names };
}

/** What the last notice said, once: the sign-out that follows takes it. */
export function keykeeperTakeHeardSignOut(): { userId: UserId; twoStepRequiredBy: string[] } | null {
  const said = heard;
  heard = null;
  return said;
}
