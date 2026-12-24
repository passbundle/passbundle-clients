// Keykeeper: what the email links' pages say when the server refuses (DESIGN.md,
// "Notices and Cancel"): the server's own words ("This link doesn't work any
// more. ...", a policy's, Strict's), and whether trying again could help. A
// 400 or a 404 is the server's last word on that link; anything else (too many
// requests, no connection, the server's own trouble) may pass.

import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

export type KeykeeperEmailLinkRefusal = {
  /** The server's words, or ours where it gave none that can be shown. */
  text: string;
  /** Trying again can't help, so the page offers no button. */
  final: boolean;
};

export function keykeeperEmailLinkRefusal(e: unknown): KeykeeperEmailLinkRefusal {
  return {
    text: keykeeperRecoveryErrorText(e),
    final: e instanceof ErrorResponse && (e.statusCode === 400 || e.statusCode === 404),
  };
}
