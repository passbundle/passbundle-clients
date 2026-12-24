// Keykeeper: registering and comparing the user key's signing key at every
// unlock with the master password (DESIGN.md, "What the server stores and
// answers", "The user key's signing key"), against the vectors' keys and
// real P-384 signatures.

import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import {
  MasterPasswordAuthenticationHash,
  MasterPasswordSalt,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import { PBKDF2KdfConfig, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import { KdfConfigService } from "../../abstractions/kdf-config.service";
import { KeyService } from "../../abstractions/key.service";

import { fromB64Strict } from "./bytes";
import * as vectors from "./recovery-code-v1.vectors.json";
import { KeykeeperSigningKeyCheck } from "./signing-key-check";
import { registerHash, userKeyProofChecks } from "./user-key-signing";

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((b) => parseInt(b, 16)));

const ben = vectors.signingKeys[0];
const ana = vectors.signingKeys[1];
const registerVector = vectors.challenges[0];

const BEN_ID = ben.userId as UserId;
const BEN_USER_KEY = new SymmetricCryptoKey(hex(ben.userKey)) as UserKey;
const PASSWORD = "seven owls hum softly at dawn";
const PASSWORD_HASH =
  "cHFyc3R1dnd4eXp7fH1+f4CBgoOEhYaHiImKi4yNjo8=" as MasterPasswordAuthenticationHash;
const SALT = "ben@example.test" as MasterPasswordSalt;
const KDF = new PBKDF2KdfConfig(600_000);
const CHALLENGE = registerVector.challenge;

function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

function allLoggedText(logService: MockProxy<LogService>): string {
  const methods = [
    logService.debug,
    logService.info,
    logService.warning,
    logService.error,
    logService.write,
  ];
  return methods
    .flatMap((fn) => fn.mock.calls)
    .flat()
    .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
    .join("\n");
}

describe("KeykeeperSigningKeyCheck", () => {
  let apiService: MockProxy<ApiService>;
  let keyService: MockProxy<KeyService>;
  let masterPasswordService: MockProxy<MasterPasswordServiceAbstraction>;
  let kdfConfigService: MockProxy<KdfConfigService>;
  let logService: MockProxy<LogService>;
  let check: KeykeeperSigningKeyCheck;

  beforeEach(() => {
    apiService = mock<ApiService>();
    keyService = mock<KeyService>();
    masterPasswordService = mock<MasterPasswordServiceAbstraction>();
    kdfConfigService = mock<KdfConfigService>();
    logService = mock<LogService>();

    keyService.userKey$.mockReturnValue(of(BEN_USER_KEY));
    kdfConfigService.getKdfConfig.mockResolvedValue(KDF);
    masterPasswordService.saltForUser$.mockReturnValue(of(SALT));
    masterPasswordService.makeMasterPasswordAuthenticationData.mockResolvedValue({
      salt: SALT,
      kdf: KDF,
      masterPasswordAuthenticationHash: PASSWORD_HASH,
    });

    check = new KeykeeperSigningKeyCheck(
      apiService,
      keyService,
      masterPasswordService,
      kdfConfigService,
      logService,
    );
  });

  it("uses Ben's entry from the recovery vectors", () => {
    expect(ben.name).toBe("Ben's");
    expect(ana.name).toBe("Ana's");
    expect(registerVector.purpose).toBe("register");
  });

  it("asks nothing of the server without a master password or without a user key", async () => {
    expect(await check.check(BEN_ID, null)).toBe("nothing");
    expect(await check.check(BEN_ID, "")).toBe("nothing");
    expect(apiService.send).not.toHaveBeenCalled();

    keyService.userKey$.mockReturnValueOnce(of(null));
    expect(await check.check(BEN_ID, PASSWORD)).toBe("nothing");
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("makes one profile request and registers nothing when the stored key equals the derived one", async () => {
    apiService.send.mockResolvedValueOnce({ keykeeperSigningKey: ben.publicKey });

    expect(await check.check(BEN_ID, PASSWORD)).toBe("same");
    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith("GET", "/accounts/profile", null, true, true);
    expect(masterPasswordService.makeMasterPasswordAuthenticationData).not.toHaveBeenCalled();
  });

  it.each([
    ["null", null],
    ["another key (Ana's)", ana.publicKey],
  ])("registers Ben's derived key when the stored key is %s", async (_label, storedSigningKey) => {
    apiService.send.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path === "/accounts/profile") {
        return { keykeeperSigningKey: storedSigningKey };
      }
      if (method === "POST" && path === "/keykeeper/user-key-signing-key/challenge") {
        return {
          challenge: CHALLENGE,
          expiresAt: "2026-12-22T10:46:00.000000Z",
          object: "keykeeperChallenge",
        };
      }
      if (method === "PUT" && path === "/keykeeper/user-key-signing-key") {
        return { registered: true, replaced: storedSigningKey != null };
      }
      throw new Error(`Unexpected call: ${method} ${path}`);
    });

    expect(await check.check(BEN_ID, PASSWORD)).toBe("registered");

    expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
      PASSWORD,
      KDF,
      SALT,
    );
    expect(apiService.send).toHaveBeenCalledTimes(3);
    expect(apiService.send).toHaveBeenNthCalledWith(
      1,
      "GET",
      "/accounts/profile",
      null,
      true,
      true,
    );
    expect(apiService.send).toHaveBeenNthCalledWith(
      2,
      "POST",
      "/keykeeper/user-key-signing-key/challenge",
      null,
      true,
      true,
    );

    const [, putPath, putBody, putAuthed, putHasResponse] = apiService.send.mock.calls[2];
    expect(putPath).toBe("/keykeeper/user-key-signing-key");
    expect(putAuthed).toBe(true);
    expect(putHasResponse).toBe(true);
    expect(Object.keys(putBody).sort()).toEqual([
      "challenge",
      "masterPasswordHash",
      "publicKey",
      "signature",
    ]);
    expect(putBody.masterPasswordHash).toBe(PASSWORD_HASH);
    expect(putBody.publicKey).toBe(ben.publicKey);
    expect(putBody.challenge).toBe(CHALLENGE);

    const publicKeyBytes = fromB64Strict(ben.publicKey)!;
    const challengeBytes = fromB64Strict(CHALLENGE)!;
    expect(
      await userKeyProofChecks(
        publicKeyBytes,
        "register",
        BEN_ID,
        challengeBytes,
        await registerHash(publicKeyBytes),
        putBody.signature,
      ),
    ).toBe(true);
    expect(putBody.signature).toBe(registerVector.signature);
  });

  describe("failures", () => {
    const assertFailedSafely = (expectedSnippet?: string) => {
      expect(logService.warning).toHaveBeenCalledTimes(1);
      const logged = allLoggedText(logService);
      if (expectedSnippet != null) {
        expect(logged).toContain(expectedSnippet);
      }
      expect(logged).not.toContain(PASSWORD);
      expect(logged).not.toContain(PASSWORD_HASH);
      expect(logged).not.toContain(ben.userKey);
      expect(logged).not.toContain(ben.d);
      expect(logged).not.toContain(ben.publicKey);
      expect(logged).not.toContain(registerVector.signature);
    };

    it("returns failed and logs safely when the profile request rejects", async () => {
      apiService.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));

      await expect(check.check(BEN_ID, PASSWORD)).resolves.toBe("failed");
      assertFailedSafely("Failed to fetch");
    });

    it("returns failed and logs safely when the challenge request rejects", async () => {
      apiService.send
        .mockResolvedValueOnce({ keykeeperSigningKey: null })
        .mockRejectedValueOnce(new Error("Challenge service unavailable"));

      await expect(check.check(BEN_ID, PASSWORD)).resolves.toBe("failed");
      assertFailedSafely("Challenge service unavailable");
    });

    it("returns failed and logs the server's message without secrets when the PUT rejects", async () => {
      const refusalMessage = "That took too long, so nothing was saved. Try again.";
      const refusal = new ErrorResponse(
        {
          message: refusalMessage,
          validationErrors: { "": [refusalMessage] },
          errorModel: { message: refusalMessage, object: "error" },
          error: "",
          error_description: "",
          object: "error",
        },
        400,
      );
      apiService.send
        .mockResolvedValueOnce({ keykeeperSigningKey: null })
        .mockResolvedValueOnce({ challenge: CHALLENGE })
        .mockRejectedValueOnce(refusal);

      await expect(check.check(BEN_ID, PASSWORD)).resolves.toBe("failed");
      assertFailedSafely(refusalMessage);
    });

    it("redacts secrets even if an unexpected error echoes the password, hash, key, or signature", async () => {
      apiService.send
        .mockResolvedValueOnce({ keykeeperSigningKey: null })
        .mockResolvedValueOnce({ challenge: CHALLENGE })
        .mockRejectedValueOnce(
          new Error(
            `Echoed ${PASSWORD} and ${PASSWORD_HASH} and ${ben.publicKey} and ${registerVector.signature}`,
          ),
        );

      await expect(check.check(BEN_ID, PASSWORD)).resolves.toBe("failed");
      assertFailedSafely();

      // The next unlock tries again and succeeds.
      apiService.send.mockResolvedValueOnce({ keykeeperSigningKey: ben.publicKey });
      await expect(check.check(BEN_ID, PASSWORD)).resolves.toBe("same");
    });
  });

  it("runs at most one check at a time per user, making one profile request for two concurrent calls", async () => {
    const profileGate = held<{ keykeeperSigningKey: string }>();
    apiService.send.mockImplementationOnce(() => profileGate.promise);

    const first = check.check(BEN_ID, PASSWORD);
    const second = check.check(BEN_ID, PASSWORD);
    expect(second).toBe(first);

    profileGate.resolve({ keykeeperSigningKey: ben.publicKey });
    expect(await Promise.all([first, second])).toEqual(["same", "same"]);
    expect(apiService.send).toHaveBeenCalledTimes(1);
  });
});
