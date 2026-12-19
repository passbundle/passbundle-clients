// Keykeeper: an account's quantum-safe key pair (DESIGN.md in the meta repo,
// "Quantum-safe encryption", "Keys"), made where the account's keys are first
// made (sign-up, setting a first password with single sign-on, an account
// without keys), beside upstream's RSA pair. Organizations' keys are wrapped to
// its public key; its private form is kept only as a type 2 string under the
// user key, which `seal` makes (upstream's EncryptService.encryptBytes).
import { HybridKeyPair } from "./hybrid";

/** What sign-up and the like send for the account's hybrid key pair. */
export type KeykeeperAccountHybridKeys = {
  keykeeperKemPublicKey: string;
  keykeeperKemPrivateKey: string;
};

export async function newAccountHybridKeys(
  seal: (privateForm: Uint8Array) => Promise<string>,
): Promise<KeykeeperAccountHybridKeys> {
  const pair = await HybridKeyPair.generate();
  return {
    keykeeperKemPublicKey: pair.publicKeyBase64(),
    keykeeperKemPrivateKey: await seal(pair.privateForm()),
  };
}

/**
 * The same pair's private form sealed again under a new user key, for a key
 * change (rotation): the same seed, so the public key and every wrap to it stay.
 */
export async function resealAccountHybridKey(
  pair: HybridKeyPair,
  seal: (privateForm: Uint8Array) => Promise<string>,
): Promise<string> {
  return seal(pair.privateForm());
}
