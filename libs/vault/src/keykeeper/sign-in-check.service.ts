// Keykeeper: "Check sign-in" (DESIGN.md, "Assisted password change", "Check
// sign-in"), for the item's view. The browser extension checks; the web vault
// hands the login to the extension, which opens its own page to start it.

import { Observable } from "rxjs";

import { SignInCheckRecord } from "@bitwarden/common/vault/keykeeper/sign-in-check";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

export abstract class KeykeeperSignInCheckService {
  /** Whether the person may check the item's sign-in here (the guard aside). */
  abstract available(cipher: CipherView): boolean;
  /**
   * The item's last check, for the account: in the extension, from this
   * browser; elsewhere, nothing until the synced "last used" map keeps it.
   */
  abstract lastCheck$(cipherId: string): Observable<SignInCheckRecord | null>;
  /** Starts the check, or hands the login over, saying why not when it can't. Answers whether it did. */
  abstract check(cipher: CipherView): Promise<boolean>;
}
