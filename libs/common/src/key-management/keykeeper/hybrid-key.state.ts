// Keykeeper: the account's quantum-safe key pair (DESIGN.md in the meta repo,
// "Quantum-safe encryption", "Keys"), as the server sends it with the token and
// the profile: the public key (standard base64 of 1,668 bytes) and the private
// form, a type 2 string under the user key. Never kept opened: KeyService
// opens the private form with the user key when it's needed.
import { CRYPTO_DISK, UserKeyDefinition } from "@bitwarden/state";

export type KeykeeperHybridKeyData = {
  /** Standard base64 of the 1,668-byte hybrid public key. */
  publicKey: string;
  /** The 35-byte private form as a type 2 string under the user key. */
  privateKey: string;
};

export const USER_KEYKEEPER_HYBRID_KEY = new UserKeyDefinition<KeykeeperHybridKeyData>(
  CRYPTO_DISK,
  "keykeeperHybridKey",
  {
    deserializer: (obj) => obj,
    clearOn: ["logout"],
  },
);
