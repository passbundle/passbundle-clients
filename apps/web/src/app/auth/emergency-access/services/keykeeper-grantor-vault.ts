// Keykeeper: a legacy contact's View, without upstream's RSA path (DESIGN.md in
// the meta repo, "Legacy contacts", "On the hybrid wrap"). Upstream's View
// decrypts the grantor's items inside the SDK (`view_vault_items`), which
// opens only an RSA wrap of the grantor's user key. Here the contact's app has
// opened the quantum-safe wrap itself, so a short-lived SDK client of its own,
// whose user key is the grantor's (`initialize_user_crypto`'s `decryptedKey`),
// decrypts the items the server's view sent. The SDK starts a client only
// with an RSA private key, so it gets a throwaway one sealed under that key:
// nothing is ever wrapped to it, and it goes with the client. The client never
// talks to the server, nothing it holds is stored or sent, and it's freed once
// the items are decrypted.
import { asUuid } from "@bitwarden/common/platform/abstractions/sdk/sdk.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { CipherData } from "@bitwarden/common/vault/models/data/cipher.data";
import { Cipher } from "@bitwarden/common/vault/models/domain/cipher";
import { CipherResponse } from "@bitwarden/common/vault/models/response/cipher.response";
import {
  DecryptCipherResult,
  EncString as SdkEncString,
  ManagedSettingsClient,
  PasswordManagerClient,
  PureCrypto,
} from "@bitwarden/sdk-internal";

/** Makes an SDK client, as upstream's SdkClientFactory does. */
export type MakeSdkClient = (
  ...args: ConstructorParameters<typeof PasswordManagerClient>
) => Promise<PasswordManagerClient>;

/** Who the grantor is, as the contact's list of grantors names them. */
export type GrantorOfView = { userId: string; email: string };

/**
 * The grantor's items, as the server's view sends them, decrypted with the
 * grantor's user key (64 bytes, opened from the legacy contact's wrap).
 */
export async function decryptGrantorItems(
  makeClient: MakeSdkClient,
  grantor: GrantorOfView,
  grantorUserKey: Uint8Array,
  items: CipherResponse[],
): Promise<DecryptCipherResult> {
  if (grantorUserKey.length !== 64) {
    throw new Error("A grantor's user key is 64 bytes.");
  }
  const client = await makeClient(
    // It never signs in or calls the server.
    { get_access_token: () => Promise.resolve(undefined) },
    undefined,
    new ManagedSettingsClient(),
  );
  try {
    await client.crypto().initialize_user_crypto({
      userId: asUuid(grantor.userId),
      email: grantor.email,
      // Unused: nothing here derives a key from a password.
      kdfParams: { pBKDF2: { iterations: 600_000 } },
      accountCryptographicState: {
        V1: {
          private_key: PureCrypto.wrap_decapsulation_key(
            PureCrypto.rsa_generate_keypair(),
            grantorUserKey,
          ) as SdkEncString,
        },
      },
      method: { decryptedKey: { decrypted_user_key: Utils.fromBufferToB64(grantorUserKey) } },
    });
    const sdkItems = items.map((item) => new Cipher(new CipherData(item)).toSdkCipher());
    return await client.vault().ciphers().decrypt_list_full_with_failures(sdkItems);
  } finally {
    client.free();
  }
}
