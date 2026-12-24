import { CipherResponse } from "@bitwarden/common/vault/models/response/cipher.response";
import { PasswordManagerClient, PureCrypto } from "@bitwarden/sdk-internal";

import { decryptGrantorItems, MakeSdkClient } from "./keykeeper-grantor-vault";

// A legacy contact's View decrypts the grantor's items in a short-lived SDK
// client whose user key is the grantor's (DESIGN.md in the meta repo, "Legacy
// contacts", "On the hybrid wrap"). These run the real SDK (its Node build).

const GRANTOR = { userId: "b3e6a9d2-5c8f-4e1b-a4d7-0f2c6e9b3a58", email: "ben@example.test" };

/** An item as the server's view sends it: personal, under `key` (the user key or its own). */
function item(
  id: string,
  type: 1 | 2,
  key: Uint8Array,
  fields: { name: string; notes?: string; username?: string; password?: string; uri?: string },
  itemKey?: string,
) {
  const enc = (value: string) => PureCrypto.symmetric_encrypt_string(value, key);
  return new CipherResponse({
    object: "cipherDetails",
    id,
    organizationId: null,
    folderId: null,
    type,
    name: enc(fields.name),
    notes: fields.notes == null ? null : enc(fields.notes),
    key: itemKey ?? null,
    favorite: false,
    reprompt: 0,
    edit: true,
    viewPassword: true,
    organizationUseTotp: false,
    revisionDate: "2026-12-22T10:00:00.000Z",
    creationDate: "2026-12-22T10:00:00.000Z",
    deletedDate: null,
    archivedDate: null,
    attachments: null,
    fields: null,
    passwordHistory: null,
    collectionIds: [],
    login:
      type === 1
        ? {
            username: enc(fields.username!),
            password: enc(fields.password!),
            uris: [{ uri: enc(fields.uri!), match: null, uriChecksum: null }],
            totp: null,
            passwordRevisionDate: null,
            fido2Credentials: null,
          }
        : null,
    secureNote: type === 2 ? { type: 0 } : null,
  });
}

const makeClient: MakeSdkClient = (...args) => Promise.resolve(new PasswordManagerClient(...args));

describe("a legacy contact's View: the grantor's items, decrypted with the grantor's key", () => {
  const grantorKey = PureCrypto.make_user_key_aes256_cbc_hmac();
  const ownKey = PureCrypto.make_user_key_aes256_cbc_hmac();

  it("decrypts items under the user key, and items with keys of their own", async () => {
    const bank = item("6d0f3a1c-2b4e-4c8d-9f0a-1e2d3c4b5a69", 1, grantorKey, {
      name: "Bank",
      notes: "Branch on Main Street",
      username: "ben",
      password: "correct horse battery staple",
      uri: "https://bank.example.test",
    });
    const note = item(
      "7e1a4b2d-3c5f-4d9e-8a1b-2f3e4d5c6b7a",
      2,
      ownKey,
      { name: "Alarm code", notes: "4711" },
      PureCrypto.wrap_symmetric_key(ownKey, grantorKey),
    );

    const result = await decryptGrantorItems(makeClient, GRANTOR, grantorKey, [bank, note]);

    expect(result.failures).toHaveLength(0);
    const byName = Object.fromEntries(result.successes.map((c) => [c.name, c]));
    expect(Object.keys(byName).sort()).toEqual(["Alarm code", "Bank"]);
    expect(byName["Bank"].notes).toBe("Branch on Main Street");
    expect(byName["Bank"].login?.username).toBe("ben");
    expect(byName["Bank"].login?.password).toBe("correct horse battery staple");
    expect(byName["Bank"].login?.uris?.[0].uri).toBe("https://bank.example.test");
    expect(byName["Alarm code"].notes).toBe("4711");
  });

  it("lists an item whose own key another key wrapped as a failure, and still decrypts the rest", async () => {
    const good = item("8f2b5c3e-4d6a-4eaf-9b2c-3a4f5e6d7c8b", 2, grantorKey, {
      name: "Will",
      notes: "In the safe",
    });
    const other = item(
      "9a3c6d4f-5e7b-4fb0-8c3d-4b5a6f7e8d9c",
      2,
      ownKey,
      { name: "Not Ben's", notes: "?" },
      PureCrypto.wrap_symmetric_key(ownKey, PureCrypto.make_user_key_aes256_cbc_hmac()),
    );

    const result = await decryptGrantorItems(makeClient, GRANTOR, grantorKey, [good, other]);

    expect(result.successes.map((c) => c.name)).toEqual(["Will"]);
    expect(result.failures.map((c) => String(c.id))).toEqual([String(other.id)]);
  });

  it("refuses a key that isn't 64 bytes", async () => {
    await expect(
      decryptGrantorItems(makeClient, GRANTOR, grantorKey.subarray(0, 32), []),
    ).rejects.toThrow("A grantor's user key is 64 bytes.");
  });

  it("frees its client once the items are decrypted", async () => {
    let made: PasswordManagerClient | undefined;
    const free = jest.fn();
    const tracking: MakeSdkClient = async (...args) => {
      made = new PasswordManagerClient(...args);
      const original = made.free.bind(made);
      made.free = () => {
        free();
        original();
      };
      return made;
    };
    await decryptGrantorItems(tracking, GRANTOR, grantorKey, []);
    expect(free).toHaveBeenCalledTimes(1);
  });
});
