// Keykeeper: what starts the recovery code's grant (DESIGN.md, "The recovery
// code (D47.1)", "Using it", step 2), for KeykeeperRecoveryCodeLoginStrategy.

import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";

export class KeykeeperRecoveryCodeLoginCredentials {
  readonly type = AuthenticationType.KeykeeperRecoveryCode;

  constructor(
    /** The account's email, as typed. */
    public email: string,
    /**
     * The proof from the typed words (`recoveryProof`), standard base64. Kept
     * in memory only: it goes with each step, never to storage.
     */
    public proof: string,
    /**
     * A request already under way on this device, to come back to it after
     * the wait (its id and this device's token).
     */
    public recovery?: { id: string; token: string },
  ) {}
}
