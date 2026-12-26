import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

/**
 * Keykeeper: the server's refusal to turn off the last method that counts
 * while an organization requires two-step login (DESIGN.md, "Your last method
 * stays while a rule covers you"): its whole sentence, which says what to do
 * instead, so the window keeps it on screen. Null for any other error.
 */
export function keykeeperLastMethodStays(error: unknown): string | null {
  const message = error instanceof ErrorResponse ? error.getSingleMessage() : null;
  return message != null && message.includes("so this can't be turned off yet")
    ? message.trim()
    : null;
}
