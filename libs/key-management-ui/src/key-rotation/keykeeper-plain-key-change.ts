// Keykeeper: the key change dialog's key change, when the app makes it itself
// (DESIGN.md, "A key change makes a new code" (R1) and "A key change carries
// the new one" (H3)). Upstream's dialog changes the key through the SDK, which
// builds and sends the request itself, so nothing can show a new recovery code
// for the new user key in between or add it and the new signing key to the
// same request; it also moves the account to encryption this server doesn't
// keep. The web vault provides this, and KeyRotationDialogService uses it for a
// key change with the master password once the password checks out.

import { UserId } from "@bitwarden/user-core";

export abstract class KeykeeperPlainKeyChange {
  /**
   * Changes the account's encryption key, keeping its master password. True
   * once it's done (the app then signs out); it throws with what stopped it.
   */
  abstract changeKey(masterPassword: string, userId: UserId): Promise<boolean>;
}
