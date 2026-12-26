import { MockProxy } from "jest-mock-extended";
import mock from "jest-mock-extended/lib/Mock";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { Policy } from "@bitwarden/common/admin-console/models/domain/policy";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { InternalMasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import {
  MasterKeyWrappedUserKey,
  MasterPasswordAuthenticationData,
  MasterPasswordAuthenticationHash,
  MasterPasswordSalt,
  MasterPasswordUnlockData,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { ListResponse } from "@bitwarden/common/models/response/list.response";
import { UserKeyResponse } from "@bitwarden/common/models/response/user-key.response";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { SdkClientFactory } from "@bitwarden/common/platform/abstractions/sdk/sdk-client-factory";
import { SdkLoadService } from "@bitwarden/common/platform/abstractions/sdk/sdk-load.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { MockSdkService } from "@bitwarden/common/platform/spec/mock-sdk.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherResponse } from "@bitwarden/common/vault/models/response/cipher.response";
import { newGuid } from "@bitwarden/guid";
import {
  HybridKeyPair,
  HybridRefusal,
  KeykeeperLegacyContactNoHybridKeyError,
  KeyService,
  openLegacyContactKey,
  wrapLegacyContactKey,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  DEFAULT_KDF_CONFIG,
  EncryptService,
  KdfType,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";
import {
  EmergencyAccessClient,
  GranteeEmergencyAccess as SdkGranteeEmergencyAccess,
  GrantorEmergencyAccess as SdkGrantorEmergencyAccess,
  PasswordManagerClient,
  Policy as SdkPolicy,
  PureCrypto,
} from "@bitwarden/sdk-internal";

import { useNodeWebCrypto } from "../../../keykeeper/webcrypto.spec-util";
import { EmergencyAccessStatusType } from "../enums/emergency-access-status-type";
import { EmergencyAccessType } from "../enums/emergency-access-type";
import { GranteeEmergencyAccess, GrantorEmergencyAccess } from "../models/emergency-access";
import { EmergencyAccessPasswordRequest } from "../request/emergency-access-password.request";
import {
  EmergencyAccessGranteeDetailsResponse,
  EmergencyAccessGrantorDetailsResponse,
  EmergencyAccessPasswordResponse,
  EmergencyAccessTakeoverResponse,
  EmergencyAccessViewResponse,
} from "../response/emergency-access.response";

import { EmergencyAccessApiService } from "./emergency-access-api.service";
import { EmergencyAccessService } from "./emergency-access.service";

useNodeWebCrypto();

/** The SDK's Node build is loaded already in jest; this only marks it ready, as the apps do at start. */
class TestSdkLoadService extends SdkLoadService {
  protected load(): Promise<void> {
    return Promise.resolve();
  }
}
beforeAll(async () => {
  await new TestSdkLoadService().loadAndInit();
});

describe("EmergencyAccessService", () => {
  let emergencyAccessApiService: MockProxy<EmergencyAccessApiService>;
  let apiService: MockProxy<ApiService>;
  let keyService: MockProxy<KeyService>;
  let legacyCompatKeyService: MockProxy<LegacyCompatKeyService>;
  let encryptService: MockProxy<EncryptService>;
  let cipherService: MockProxy<CipherService>;
  let logService: MockProxy<LogService>;
  let emergencyAccessService: EmergencyAccessService;
  let masterPasswordService: MockProxy<InternalMasterPasswordServiceAbstraction>;
  let sdkService: MockSdkService;
  let configService: MockProxy<ConfigService>;
  let sdkClientFactory: MockProxy<SdkClientFactory>;
  let tokenService: MockProxy<TokenService>;

  const mockNewUserKey = new SymmetricCryptoKey(new Uint8Array(64)) as UserKey;
  const mockUserId = newGuid() as UserId;

  beforeAll(() => {
    emergencyAccessApiService = mock<EmergencyAccessApiService>();
    apiService = mock<ApiService>();
    keyService = mock<KeyService>();
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    encryptService = mock<EncryptService>();
    cipherService = mock<CipherService>();
    logService = mock<LogService>();
    masterPasswordService = mock<InternalMasterPasswordServiceAbstraction>();
    sdkService = new MockSdkService();
    configService = mock<ConfigService>();
    sdkClientFactory = mock<SdkClientFactory>();
    tokenService = mock<TokenService>();

    emergencyAccessService = new EmergencyAccessService(
      emergencyAccessApiService,
      apiService,
      keyService,
      legacyCompatKeyService,
      encryptService,
      cipherService,
      logService,
      masterPasswordService,
      sdkService,
      mockAccountServiceWith(mockUserId),
      configService,
      sdkClientFactory,
      tokenService,
    );
  });

  beforeEach(() => {
    configService.getFeatureFlag.mockResolvedValue(false);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  describe("3 step setup process", () => {
    afterEach(() => {
      jest.resetAllMocks();
    });

    describe("Step 1: invite", () => {
      it("should post an emergency access invitation", async () => {
        // Arrange
        const email = "test@example.com";
        const type = EmergencyAccessType.View;
        const waitTimeDays = 5;

        emergencyAccessApiService.postEmergencyAccessInvite.mockResolvedValueOnce();

        // Act
        await emergencyAccessService.invite(email, type, waitTimeDays);

        // Assert
        expect(emergencyAccessApiService.postEmergencyAccessInvite).toHaveBeenCalledWith({
          email: email.trim(),
          type: type,
          waitTimeDays: waitTimeDays,
        });
      });
    });

    describe("Step 2: accept", () => {
      it("should post an emergency access accept request", async () => {
        // Arrange
        const id = "some-id";
        const token = "some-token";

        emergencyAccessApiService.postEmergencyAccessAccept.mockResolvedValueOnce();

        // Act
        await emergencyAccessService.accept(id, token);

        // Assert
        expect(emergencyAccessApiService.postEmergencyAccessAccept).toHaveBeenCalledWith(id, {
          token: token,
        });
      });
    });

    describe("Step 3: confirm", () => {
      // Keykeeper: the user key wrapped to the grantee's quantum-safe key, never
      // RSA (DESIGN.md, "Legacy contacts", "On the hybrid wrap").
      it("wraps the user key to the grantee's quantum-safe key, for this entry, grantor, and grantee", async () => {
        const id = newGuid();
        const granteeId = newGuid();
        const grantee = await HybridKeyPair.generate();
        const userKey = crypto.getRandomValues(new Uint8Array(64));
        keyService.userKey$.mockReturnValue(of(new SymmetricCryptoKey(userKey) as UserKey));
        emergencyAccessApiService.postEmergencyAccessConfirm.mockResolvedValueOnce();

        await emergencyAccessService.confirm(id, granteeId, grantee.publicKey, mockUserId);

        const [sentTo, request] =
          emergencyAccessApiService.postEmergencyAccessConfirm.mock.calls[0];
        expect(sentTo).toBe(id);
        expect(request.key).toMatch(/^pq1\./);
        const ids = { emergencyAccessId: id, grantorId: mockUserId, granteeId };
        expect(Array.from(await openLegacyContactKey(grantee, request.key, ids))).toEqual(
          Array.from(userKey),
        );
        // Bound to this grantee: read as another, it doesn't open.
        await expect(
          openLegacyContactKey(grantee, request.key, { ...ids, granteeId: newGuid() }),
        ).rejects.toBeInstanceOf(HybridRefusal);
        expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
      });

      it("refuses a key that isn't a quantum-safe key, an RSA key included, and sends nothing", async () => {
        keyService.userKey$.mockReturnValue(
          of(new SymmetricCryptoKey(new Uint8Array(64)) as UserKey),
        );
        const rsaSpki = Utils.fromB64ToArray("MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA");

        await expect(
          emergencyAccessService.confirm(newGuid(), newGuid(), rsaSpki, mockUserId),
        ).rejects.toBeInstanceOf(HybridRefusal);
        expect(emergencyAccessApiService.postEmergencyAccessConfirm).not.toHaveBeenCalled();
        expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
      });
    });
  });

  // Keykeeper: View opens the wrap with this account's own quantum-safe key and
  // decrypts the grantor's items in a short-lived SDK client of its own, never
  // through the SDK's RSA view (DESIGN.md, "Legacy contacts", "On the hybrid
  // wrap"). The SDK here is its real Node build.
  describe("getViewOnlyCiphers", () => {
    const id = newGuid();
    const grantorId = newGuid();
    const activeUserId = newGuid() as UserId;
    let contact: HybridKeyPair;
    let grantorKey: Uint8Array;

    beforeEach(async () => {
      contact = await HybridKeyPair.generate();
      grantorKey = PureCrypto.make_user_key_aes256_cbc_hmac();
      keyService.hybridKeyPair$.mockReturnValue(of(contact));
      emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue(
        grantedList(id, grantorId),
      );
      sdkClientFactory.createSdkClient.mockImplementation((...args) =>
        Promise.resolve(new PasswordManagerClient(...args)),
      );
      cipherService.getLocaleSortingFunction.mockReturnValue((a: any, b: any) =>
        a.name.localeCompare(b.name),
      );
    });

    const view = async (wrap: string, ciphers: CipherResponse[]) =>
      emergencyAccessApiService.postEmergencyAccessView.mockResolvedValue({
        keyEncrypted: wrap,
        ciphers,
      } as EmergencyAccessViewResponse);
    const ids = () => ({ emergencyAccessId: id, grantorId, granteeId: activeUserId });

    it("opens the wrap with this account's own key and decrypts the grantor's items, sorted, never through the SDK's view", async () => {
      const sdkView = mockSdkViewCiphers(activeUserId);
      await view(await wrapLegacyContactKey(grantorKey, contact.publicKey, ids()), [
        grantorItem(grantorKey, "Will"),
        grantorItem(grantorKey, "Bank"),
      ]);

      const result = await emergencyAccessService.getViewOnlyCiphers(id, activeUserId);

      expect(result.map((c) => c.name)).toEqual(["Bank", "Will"]);
      expect(result.every((c) => !c.decryptionFailure)).toBe(true);
      expect(emergencyAccessApiService.postEmergencyAccessView).toHaveBeenCalledWith(id);
      expect(sdkView).not.toHaveBeenCalled();
      expect(sdkClientFactory.createSdkClient).toHaveBeenCalledTimes(1);
    });

    it("marks items whose key doesn't open", async () => {
      await view(await wrapLegacyContactKey(grantorKey, contact.publicKey, ids()), [
        grantorItem(grantorKey, "Bank"),
        grantorItem(grantorKey, "Not this", PureCrypto.make_user_key_aes256_cbc_hmac()),
      ]);

      const result = await emergencyAccessService.getViewOnlyCiphers(id, activeUserId);

      expect(result.map((c) => [c.name, !!c.decryptionFailure])).toEqual(
        expect.arrayContaining([
          ["Bank", false],
          ["[error: cannot decrypt]", true],
        ]),
      );
    });

    it.each([
      ["made for another grantor", async () => ({ ...ids(), grantorId: newGuid() })],
      ["made for another entry", async () => ({ ...ids(), emergencyAccessId: newGuid() })],
      ["made for another contact", async () => ({ ...ids(), granteeId: newGuid() })],
    ])("refuses a wrap %s, decrypting nothing", async (_, boundTo) => {
      await view(await wrapLegacyContactKey(grantorKey, contact.publicKey, await boundTo()), [
        grantorItem(grantorKey, "Bank"),
      ]);

      await expect(
        emergencyAccessService.getViewOnlyCiphers(id, activeUserId),
      ).rejects.toBeInstanceOf(HybridRefusal);
      expect(sdkClientFactory.createSdkClient).not.toHaveBeenCalled();
    });

    it("refuses an RSA wrap and one to another person's key", async () => {
      const someoneElse = await HybridKeyPair.generate();
      for (const [wrap, stage] of [
        ["4.c29tZSBSU0Egd3JhcA==", "prefix"],
        [await wrapLegacyContactKey(grantorKey, someoneElse.publicKey, ids()), "recipient"],
      ]) {
        await view(wrap, [grantorItem(grantorKey, "Bank")]);
        await expect(
          emergencyAccessService.getViewOnlyCiphers(id, activeUserId),
        ).rejects.toMatchObject({ stage });
      }
      expect(sdkClientFactory.createSdkClient).not.toHaveBeenCalled();
    });

    it("throws when this account's quantum-safe key isn't available, or the entry isn't in its list", async () => {
      await view(await wrapLegacyContactKey(grantorKey, contact.publicKey, ids()), []);
      keyService.hybridKeyPair$.mockReturnValue(of(null));
      await expect(emergencyAccessService.getViewOnlyCiphers(id, activeUserId)).rejects.toThrow(
        "This account's quantum-safe key isn't available. Lock and unlock, then try again.",
      );

      keyService.hybridKeyPair$.mockReturnValue(of(contact));
      emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue(
        grantedList(newGuid(), grantorId),
      );
      await expect(emergencyAccessService.getViewOnlyCiphers(id, activeUserId)).rejects.toThrow(
        "That legacy contact entry isn't in your list. Reload, then try again.",
      );
    });

    /** Gives the user's SDK client an `emergency_access().view_vault_items`, to see it's never called. */
    function mockSdkViewCiphers(userId: UserId): jest.Mock {
      const viewCiphers = jest.fn();
      const sdkClient = sdkService.simulate.userLogin(userId);
      (sdkClient as any).emergency_access = jest
        .fn()
        .mockReturnValue({ view_vault_items: viewCiphers });
      return viewCiphers;
    }
  });

  describe("takeover", () => {
    // Mock sut method params
    const id = "emergency-access-id";
    const masterPassword = "mockPassword";
    const email = "user@example.com";
    const activeUserId = newGuid() as UserId;

    // Mock method data
    const kdfConfig = DEFAULT_KDF_CONFIG;

    // Keykeeper: the grantor's key is a quantum-safe wrap to the contact's own
    // hybrid key, bound to this entry, the grantor, and the contact.
    const grantorId = newGuid();
    const grantorKeyBytes = crypto.getRandomValues(new Uint8Array(64));
    let contact: HybridKeyPair;
    let takeoverResponse: EmergencyAccessTakeoverResponse;
    let mockGrantorUserKey: UserKey;
    let salt: MasterPasswordSalt;
    let authenticationData: MasterPasswordAuthenticationData;
    let unlockData: MasterPasswordUnlockData;

    beforeAll(async () => {
      contact = await HybridKeyPair.generate();
      takeoverResponse = {
        keyEncrypted: await wrapLegacyContactKey(grantorKeyBytes, contact.publicKey, {
          emergencyAccessId: id,
          grantorId,
          granteeId: activeUserId,
        }),
        kdf: kdfConfig.kdfType,
        kdfIterations: kdfConfig.iterations,
      } as EmergencyAccessTakeoverResponse;
    });

    beforeEach(() => {
      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue(takeoverResponse);
      emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue(
        grantedList(id, grantorId),
      );
      keyService.hybridKeyPair$.mockReturnValue(of(contact));
      mockGrantorUserKey = new SymmetricCryptoKey(grantorKeyBytes) as UserKey;

      salt = email as MasterPasswordSalt;
      masterPasswordService.emailToSalt.mockReturnValue(salt);

      authenticationData = {
        salt,
        kdf: kdfConfig,
        masterPasswordAuthenticationHash:
          "masterPasswordAuthenticationHash" as MasterPasswordAuthenticationHash,
      };

      unlockData = {
        salt,
        kdf: kdfConfig,
        masterKeyWrappedUserKey: "masterKeyWrappedUserKey" as MasterKeyWrappedUserKey,
      } as MasterPasswordUnlockData;

      masterPasswordService.makeMasterPasswordAuthenticationData.mockResolvedValue(
        authenticationData,
      );
      masterPasswordService.makeMasterPasswordUnlockData.mockResolvedValue(unlockData);
    });

    it("should throw if this account's quantum-safe key isn't available", async () => {
      // Arrange
      keyService.hybridKeyPair$.mockReturnValue(of(null));

      // Act
      const promise = emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      await expect(promise).rejects.toThrow(
        "This account's quantum-safe key isn't available. Lock and unlock, then try again.",
      );
      expect(emergencyAccessApiService.postEmergencyAccessPassword).not.toHaveBeenCalled();
    });

    it.each([
      ["an RSA wrap", () => "4.c29tZSBSU0Egd3JhcA==", "prefix"],
      [
        "a wrap made for another grantor",
        () =>
          wrapLegacyContactKey(grantorKeyBytes, contact.publicKey, {
            emergencyAccessId: id,
            grantorId: newGuid(),
            granteeId: activeUserId,
          }),
        "open",
      ],
    ])("should refuse %s and set no password", async (_, wrap, stage) => {
      // Arrange
      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue({
        ...takeoverResponse,
        keyEncrypted: await wrap(),
      } as EmergencyAccessTakeoverResponse);

      // Act
      const promise = emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      await expect(promise).rejects.toMatchObject({ stage });
      expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();
      expect(emergencyAccessApiService.postEmergencyAccessPassword).not.toHaveBeenCalled();
    });

    // Keykeeper: the grantor's key it opened is zeroed once the key is made from
    // it, as far as JS allows (the key keeps copies of its own).
    it("should zero the grantor's key it opened once it has made the key from it", async () => {
      // Arrange
      const service = emergencyAccessService as unknown as {
        openGrantorKey: (...args: unknown[]) => Promise<Uint8Array>;
      };
      const open = service.openGrantorKey.bind(service);
      let opened: Uint8Array | undefined;
      const spy = jest
        .spyOn(service, "openGrantorKey")
        .mockImplementation(async (...args: unknown[]) => {
          opened = await open(...args);
          return opened;
        });

      try {
        // Act
        await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

        // Assert
        expect(opened).toHaveLength(64);
        expect(opened!.every((b) => b === 0)).toBe(true);
        expect(masterPasswordService.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
          masterPassword,
          kdfConfig,
          salt,
          mockGrantorUserKey,
        );
      } finally {
        spy.mockRestore();
      }
    });

    it("should use PBKDF2 if takeover response contains KdfType.PBKDF2_SHA256", async () => {
      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig, // default config (PBKDF2)
        salt,
      );
    });

    it("makes no new master password with the grantor's KDF settings when they're under what an account can have", async () => {
      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue({
        ...takeoverResponse,
        kdf: KdfType.PBKDF2_SHA256,
        kdfIterations: 100_000,
      } as EmergencyAccessTakeoverResponse);

      await expect(
        emergencyAccessService.takeover(id, masterPassword, email, activeUserId),
      ).rejects.toThrow(
        "This account's security settings are weaker than PassBundle allows (PBKDF2 needs at least 600,000 iterations).",
      );
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).not.toHaveBeenCalled();
    });

    it("refuses the grantor's KDF type when it's neither PBKDF2 nor Argon2id, in the core's words", async () => {
      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue({
        ...takeoverResponse,
        kdf: 2 as KdfType,
        kdfIterations: 600_000,
      } as EmergencyAccessTakeoverResponse);

      await expect(
        emergencyAccessService.takeover(id, masterPassword, email, activeUserId),
      ).rejects.toThrow("This was made by a newer PassBundle app. Update this one.");
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).not.toHaveBeenCalled();
    });

    it("should use Argon2 if takeover response contains KdfType.Argon2id", async () => {
      // Arrange
      const argon2TakeoverResponse = {
        keyEncrypted: takeoverResponse.keyEncrypted,
        kdf: KdfType.Argon2id,
        kdfIterations: 3,
        kdfMemory: 64,
        kdfParallelism: 4,
      } as EmergencyAccessTakeoverResponse;

      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue(
        argon2TakeoverResponse,
      );

      const expectedKdfConfig = new Argon2KdfConfig(
        argon2TakeoverResponse.kdfIterations,
        argon2TakeoverResponse.kdfMemory!,
        argon2TakeoverResponse.kdfParallelism!,
      );

      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        masterPassword,
        expectedKdfConfig,
        salt,
      );
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).not.toHaveBeenCalledWith(
        masterPassword,
        kdfConfig, // default config (PBKDF2)
        salt,
      );
    });

    it("should call makeMasterPasswordAuthenticationData and makeMasterPasswordUnlockData with the correct parameters", async () => {
      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      const request = new EmergencyAccessPasswordRequest(authenticationData, unlockData);

      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        salt,
      );

      expect(masterPasswordService.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        salt,
        mockGrantorUserKey,
      );

      expect(emergencyAccessApiService.postEmergencyAccessPassword).toHaveBeenCalledWith(
        id,
        request,
      );
    });

    it("should call the API method to change the grantor's master password", async () => {
      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      const request = new EmergencyAccessPasswordRequest(authenticationData, unlockData);

      expect(emergencyAccessApiService.postEmergencyAccessPassword).toHaveBeenCalledTimes(1);
      expect(emergencyAccessApiService.postEmergencyAccessPassword).toHaveBeenCalledWith(
        id,
        request,
      );
    });

    // Keykeeper: the device token the takeover's answer carries is kept by the
    // grantor's email, as a finished sign-in's is, so signing in to the account
    // from this device isn't a new device.
    it("should keep the device token the answer carries, by the grantor's email", async () => {
      // Arrange
      emergencyAccessApiService.postEmergencyAccessPassword.mockResolvedValue(
        new EmergencyAccessPasswordResponse({ TwoFactorToken: "device-token" }),
      );

      // Act
      await emergencyAccessService.takeover(id, masterPassword, "User@Example.com", activeUserId);

      // Assert
      expect(tokenService.setTwoFactorToken).toHaveBeenCalledTimes(1);
      expect(tokenService.setTwoFactorToken).toHaveBeenCalledWith(
        "user@example.com",
        "device-token",
      );
    });

    it("should keep nothing when the answer carries no device token", async () => {
      // Arrange
      emergencyAccessApiService.postEmergencyAccessPassword.mockResolvedValue(
        new EmergencyAccessPasswordResponse(null),
      );

      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      expect(tokenService.setTwoFactorToken).not.toHaveBeenCalled();
    });

    it("should keep nothing when the new master password is refused", async () => {
      // Arrange
      emergencyAccessApiService.postEmergencyAccessPassword.mockRejectedValue(
        new Error("Emergency access not valid."),
      );

      // Act
      const promise = emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      await expect(promise).rejects.toThrow("Emergency access not valid.");
      expect(tokenService.setTwoFactorToken).not.toHaveBeenCalled();
    });

    it("should use server-provided salt when present in takeover response", async () => {
      // Arrange
      const serverSalt = "server-provided-salt";
      const serverSaltAsMasterPasswordSalt = serverSalt as MasterPasswordSalt;

      const takeoverResponseWithSalt = {
        ...takeoverResponse,
        salt: serverSalt,
      } as EmergencyAccessTakeoverResponse;

      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue(
        takeoverResponseWithSalt,
      );

      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      expect(masterPasswordService.emailToSalt).not.toHaveBeenCalled();
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        serverSaltAsMasterPasswordSalt,
      );
      expect(masterPasswordService.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        serverSaltAsMasterPasswordSalt,
        mockGrantorUserKey,
      );
    });

    it("should fall back to emailToSalt when salt is absent from takeover response", async () => {
      // Arrange — takeoverResponse in beforeEach has no salt property (undefined)

      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      expect(masterPasswordService.emailToSalt).toHaveBeenCalledWith(email);
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        salt,
      );
      expect(masterPasswordService.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        salt,
        mockGrantorUserKey,
      );
    });

    it("should fall back to emailToSalt when response salt is explicitly null", async () => {
      // Arrange
      const takeoverResponseWithNullSalt = {
        ...takeoverResponse,
        salt: null,
      } as unknown as EmergencyAccessTakeoverResponse;

      emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue(
        takeoverResponseWithNullSalt,
      );

      // Act
      await emergencyAccessService.takeover(id, masterPassword, email, activeUserId);

      // Assert
      expect(masterPasswordService.emailToSalt).toHaveBeenCalledWith(email);
      expect(masterPasswordService.makeMasterPasswordAuthenticationData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        salt,
      );
      expect(masterPasswordService.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
        masterPassword,
        kdfConfig,
        salt,
        mockGrantorUserKey,
      );
    });
  });

  describe("getRotatedData", () => {
    const allowedStatuses = [
      EmergencyAccessStatusType.Confirmed,
      EmergencyAccessStatusType.RecoveryInitiated,
      EmergencyAccessStatusType.RecoveryApproved,
    ];

    const mockEmergencyAccess = {
      data: [
        createMockEmergencyAccessGranteeDetails("0", "EA 0", EmergencyAccessStatusType.Invited),
        createMockEmergencyAccessGranteeDetails("1", "EA 1", EmergencyAccessStatusType.Accepted),
        createMockEmergencyAccessGranteeDetails("2", "EA 2", EmergencyAccessStatusType.Confirmed),
        createMockEmergencyAccessGranteeDetails(
          "3",
          "EA 3",
          EmergencyAccessStatusType.RecoveryInitiated,
        ),
        createMockEmergencyAccessGranteeDetails(
          "4",
          "EA 4",
          EmergencyAccessStatusType.RecoveryApproved,
        ),
      ],
    } as ListResponse<EmergencyAccessGranteeDetailsResponse>;

    // Keykeeper: each contact's quantum-safe key, which the trust dialog
    // shows and the new user key is wrapped to (DESIGN.md, "Legacy contacts",
    // "On the hybrid wrap").
    let contact: HybridKeyPair;
    const grantorId = newGuid() as UserId;

    beforeAll(async () => {
      contact = await HybridKeyPair.generate();
    });

    beforeEach(() => {
      emergencyAccessApiService.getEmergencyAccessTrusted.mockResolvedValue(mockEmergencyAccess);
      apiService.getUserPublicKey.mockResolvedValue({
        userId: "mockUserId",
        publicKey: Utils.fromUtf8ToB64("an RSA key, which nothing is wrapped to"),
        keykeeperKemPublicKey: contact.publicKeyBase64(),
      } as UserKeyResponse);
    });

    it("Only returns emergency accesses with allowed statuses", async () => {
      const result = await emergencyAccessService.getRotatedData(
        mockNewUserKey,
        [contact.publicKey],
        grantorId,
      );

      expect(result).toHaveLength(allowedStatuses.length);
    });

    it("wraps the new user key to each contact's quantum-safe key, for that entry, this grantor, and that contact", async () => {
      const newUserKey = crypto.getRandomValues(new Uint8Array(64));
      const result = await emergencyAccessService.getRotatedData(
        new SymmetricCryptoKey(newUserKey) as UserKey,
        [contact.publicKey],
        grantorId,
      );

      for (const request of result) {
        const details = mockEmergencyAccess.data.find((d) => d.id === request.id)!;
        expect(request.keyEncrypted).toMatch(/^pq1\./);
        const opened = await openLegacyContactKey(contact, request.keyEncrypted, {
          emergencyAccessId: details.id,
          grantorId,
          granteeId: details.granteeId,
        });
        expect(Array.from(opened)).toEqual(Array.from(newUserKey));
      }
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    });

    it("gives the trust dialog the contacts' quantum-safe keys, never their RSA keys", async () => {
      const keys = await emergencyAccessService.getPublicKeys();

      expect(keys.map((k) => Utils.fromBufferToB64(k.publicKey))).toEqual(
        allowedStatuses.map(() => contact.publicKeyBase64()),
      );
    });

    it("Throws if emergency access public key is not trusted", async () => {
      const untrusted = await HybridKeyPair.generate();

      await expect(
        emergencyAccessService.getRotatedData(mockNewUserKey, [untrusted.publicKey], grantorId),
      ).rejects.toThrow("Public key for user is not trusted.");
    });

    it("throws for a contact whose account has no quantum-safe key, never falling back to RSA", async () => {
      apiService.getUserPublicKey.mockResolvedValue({
        userId: "mockUserId",
        publicKey: Utils.fromUtf8ToB64("an RSA key"),
        keykeeperKemPublicKey: null,
      } as UserKeyResponse);

      await expect(
        emergencyAccessService.getRotatedData(mockNewUserKey, [contact.publicKey], grantorId),
      ).rejects.toBeInstanceOf(KeykeeperLegacyContactNoHybridKeyError);
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    });

    it("throws if new user key is null", async () => {
      await expect(
        emergencyAccessService.getRotatedData(
          null as unknown as UserKey,
          [contact.publicKey],
          grantorId,
        ),
      ).rejects.toThrow("New user key is required for rotation.");
    });
  });

  describe("getEmergencyAccessTrusted", () => {
    it("should return an empty array if no emergency access is granted", async () => {
      emergencyAccessApiService.getEmergencyAccessTrusted.mockResolvedValue(
        new ListResponse({ Data: [] }, EmergencyAccessGranteeDetailsResponse),
      );

      const result = await emergencyAccessService.getEmergencyAccessTrusted();

      expect(result).toEqual([]);
    });

    it("should return an empty array if the API returns an empty response", async () => {
      emergencyAccessApiService.getEmergencyAccessTrusted.mockResolvedValue(
        null as unknown as ListResponse<EmergencyAccessGranteeDetailsResponse>,
      );

      const result = await emergencyAccessService.getEmergencyAccessTrusted();

      expect(result).toEqual([]);
    });

    it("should return a list of trusted emergency access contacts", async () => {
      const mockEmergencyAccess = [
        createMockEmergencyAccessGranteeDetails("1", "EA 1", EmergencyAccessStatusType.Invited),
        createMockEmergencyAccessGranteeDetails("2", "EA 2", EmergencyAccessStatusType.Invited),
        createMockEmergencyAccessGranteeDetails("3", "EA 3", EmergencyAccessStatusType.Accepted),
        createMockEmergencyAccessGranteeDetails("4", "EA 4", EmergencyAccessStatusType.Confirmed),
        createMockEmergencyAccessGranteeDetails(
          "5",
          "EA 5",
          EmergencyAccessStatusType.RecoveryInitiated,
        ),
      ];
      emergencyAccessApiService.getEmergencyAccessTrusted.mockResolvedValue({
        data: mockEmergencyAccess,
      } as ListResponse<EmergencyAccessGranteeDetailsResponse>);

      const result = await emergencyAccessService.getEmergencyAccessTrusted();

      expect(result).toHaveLength(mockEmergencyAccess.length);

      result.forEach((access, index) => {
        expect(access).toBeInstanceOf(GranteeEmergencyAccess);

        expect(access.id).toBe(mockEmergencyAccess[index].id);
        expect(access.name).toBe(mockEmergencyAccess[index].name);
        expect(access.status).toBe(mockEmergencyAccess[index].status);
        expect(access.type).toBe(mockEmergencyAccess[index].type);
      });
    });
  });

  describe("getEmergencyAccessGranted", () => {
    it("should return an empty array if no emergency access is granted", async () => {
      emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue(
        new ListResponse({ Data: [] }, EmergencyAccessGrantorDetailsResponse),
      );

      const result = await emergencyAccessService.getEmergencyAccessGranted();

      expect(result).toEqual([]);
    });

    it("should return an empty array if the API returns an empty response", async () => {
      emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue(
        null as unknown as ListResponse<EmergencyAccessGrantorDetailsResponse>,
      );

      const result = await emergencyAccessService.getEmergencyAccessGranted();

      expect(result).toEqual([]);
    });

    it("should return a list of granted emergency access contacts", async () => {
      const mockEmergencyAccess = [
        createMockEmergencyAccessGrantorDetails("1", "EA 1", EmergencyAccessStatusType.Invited),
        createMockEmergencyAccessGrantorDetails("2", "EA 2", EmergencyAccessStatusType.Invited),
        createMockEmergencyAccessGrantorDetails("3", "EA 3", EmergencyAccessStatusType.Accepted),
        createMockEmergencyAccessGrantorDetails("4", "EA 4", EmergencyAccessStatusType.Confirmed),
        createMockEmergencyAccessGrantorDetails(
          "5",
          "EA 5",
          EmergencyAccessStatusType.RecoveryInitiated,
        ),
      ];
      emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue({
        data: mockEmergencyAccess,
      } as ListResponse<EmergencyAccessGrantorDetailsResponse>);

      const result = await emergencyAccessService.getEmergencyAccessGranted();

      expect(result).toHaveLength(mockEmergencyAccess.length);

      result.forEach((access, index) => {
        expect(access).toBeInstanceOf(GrantorEmergencyAccess);

        expect(access.id).toBe(mockEmergencyAccess[index].id);
        expect(access.name).toBe(mockEmergencyAccess[index].name);
        expect(access.status).toBe(mockEmergencyAccess[index].status);
        expect(access.type).toBe(mockEmergencyAccess[index].type);
      });
    });
  });

  describe("with the SDK flag on", () => {
    const emergencyAccessId = newGuid();

    beforeEach(() => {
      configService.getFeatureFlag.mockResolvedValue(true);
    });

    describe("3 step setup process", () => {
      afterEach(() => {
        jest.resetAllMocks();
      });

      describe("Step 1: invite", () => {
        it("should invite through the active user's SDK client", async () => {
          // Arrange
          const email = "test@example.com";
          const type = EmergencyAccessType.View;
          const waitTimeDays = 5;
          const client = mockEmergencyAccessClient(mockUserId);

          // Act
          await emergencyAccessService.invite(email, type, waitTimeDays);

          // Assert
          expect(client.invite).toHaveBeenCalledWith(email, type, waitTimeDays);
        });
      });

      describe("Step 2: accept", () => {
        it("should accept through the active user's SDK client", async () => {
          // Arrange
          const token = "some-token";
          const client = mockEmergencyAccessClient(mockUserId);

          // Act
          await emergencyAccessService.accept(emergencyAccessId, token);

          // Assert
          expect(client.accept).toHaveBeenCalledWith(emergencyAccessId, token);
        });
      });

      describe("Step 3: confirm", () => {
        // Keykeeper: the SDK's confirm wraps with RSA, so confirming always
        // wraps here, to the grantee's quantum-safe key.
        it("wraps the user key itself, never through the SDK", async () => {
          // Arrange
          const granteeId = newGuid();
          const activeUserId = newGuid() as UserId;
          const grantee = await HybridKeyPair.generate();
          const client = mockEmergencyAccessClient(activeUserId);
          keyService.userKey$.mockReturnValue(
            of(new SymmetricCryptoKey(new Uint8Array(64).fill(7)) as UserKey),
          );

          // Act
          await emergencyAccessService.confirm(
            emergencyAccessId,
            granteeId,
            grantee.publicKey,
            activeUserId,
          );

          // Assert
          expect(client.confirm).not.toHaveBeenCalled();
          const [, request] = emergencyAccessApiService.postEmergencyAccessConfirm.mock.calls[0];
          const opened = await openLegacyContactKey(grantee, request.key, {
            emergencyAccessId,
            grantorId: activeUserId,
            granteeId,
          });
          expect(Array.from(opened)).toEqual(Array.from(new Uint8Array(64).fill(7)));
        });
      });
    });

    describe("status changes", () => {
      it.each([
        ["reinvite", "reinvite"],
        ["delete", "delete"],
        ["requestAccess", "initiate"],
        ["approve", "approve"],
        ["reject", "reject"],
      ] as const)("%s should call %s on the SDK client", async (method, sdkMethod) => {
        const client = mockEmergencyAccessClient(mockUserId);

        await emergencyAccessService[method](emergencyAccessId);

        expect(client[sdkMethod]).toHaveBeenCalledWith(emergencyAccessId);
      });

      it("update should send the type and wait time", async () => {
        const client = mockEmergencyAccessClient(mockUserId);

        await emergencyAccessService.update(emergencyAccessId, EmergencyAccessType.Takeover, 7);

        expect(client.update).toHaveBeenCalledWith(
          emergencyAccessId,
          EmergencyAccessType.Takeover,
          7,
        );
      });
    });

    describe("getEmergencyAccess", () => {
      it("should map the SDK emergency access", async () => {
        const client = mockEmergencyAccessClient(mockUserId);
        client.get.mockResolvedValue(
          createSdkGranteeEmergencyAccess(emergencyAccessId, EmergencyAccessStatusType.Accepted),
        );

        const result = await emergencyAccessService.getEmergencyAccess(emergencyAccessId);

        expect(client.get).toHaveBeenCalledWith(emergencyAccessId);
        expect(result).toBeInstanceOf(GranteeEmergencyAccess);
        expect(result.id).toBe(emergencyAccessId);
        expect(result.status).toBe(EmergencyAccessStatusType.Accepted);
        expect(result.type).toBe(EmergencyAccessType.View);
        expect(result.waitTimeDays).toBe(7);
      });
    });

    describe("getGrantorPolicies", () => {
      it("should map the SDK policies", async () => {
        const client = mockEmergencyAccessClient(mockUserId);
        const sdkPolicy = { id: newGuid() } as unknown as SdkPolicy;
        const policy = new Policy();
        client.get_grantor_policies.mockResolvedValue([sdkPolicy]);
        const fromSdkPolicy = jest.spyOn(Policy, "fromSdkPolicy").mockReturnValue(policy);

        const result = await emergencyAccessService.getGrantorPolicies(emergencyAccessId);

        expect(client.get_grantor_policies).toHaveBeenCalledWith(emergencyAccessId);
        expect(fromSdkPolicy).toHaveBeenCalledWith(sdkPolicy);
        expect(result).toEqual([policy]);
        fromSdkPolicy.mockRestore();
      });
    });

    describe("takeover", () => {
      const masterPassword = "mockPassword";
      const email = "user@example.com";
      const activeUserId = newGuid() as UserId;

      // Keykeeper: the SDK's takeover opens only RSA, so a takeover always
      // opens the quantum-safe wrap here.
      it("opens the grantor's key itself and sets the password, never through the SDK", async () => {
        // Arrange
        const client = mockEmergencyAccessClient(activeUserId);
        const grantorId = newGuid();
        const contact = await HybridKeyPair.generate();
        const grantorKey = crypto.getRandomValues(new Uint8Array(64));
        keyService.hybridKeyPair$.mockReturnValue(of(contact));
        emergencyAccessApiService.getEmergencyAccessGranted.mockResolvedValue(
          grantedList(emergencyAccessId, grantorId),
        );
        emergencyAccessApiService.postEmergencyAccessTakeover.mockResolvedValue({
          keyEncrypted: await wrapLegacyContactKey(grantorKey, contact.publicKey, {
            emergencyAccessId,
            grantorId,
            granteeId: activeUserId,
          }),
          kdf: KdfType.PBKDF2_SHA256,
          kdfIterations: 600_000,
          salt: email,
        } as EmergencyAccessTakeoverResponse);

        // Act
        await emergencyAccessService.takeover(
          emergencyAccessId,
          masterPassword,
          email,
          activeUserId,
        );

        // Assert
        expect(client.takeover).not.toHaveBeenCalled();
        expect(masterPasswordService.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
          masterPassword,
          expect.anything(),
          email,
          new SymmetricCryptoKey(grantorKey),
        );
        expect(emergencyAccessApiService.postEmergencyAccessPassword).toHaveBeenCalledTimes(1);
      });
    });

    describe("getEmergencyAccessTrusted", () => {
      it("should return an empty array if no emergency access is granted", async () => {
        mockEmergencyAccessClient(mockUserId).list_trusted.mockResolvedValue([]);

        const result = await emergencyAccessService.getEmergencyAccessTrusted();

        expect(result).toEqual([]);
      });

      it("should return a list of trusted emergency access contacts", async () => {
        const sdkAccesses = [
          createSdkGranteeEmergencyAccess(newGuid(), EmergencyAccessStatusType.Invited),
          createSdkGranteeEmergencyAccess(newGuid(), EmergencyAccessStatusType.Confirmed),
        ];
        mockEmergencyAccessClient(mockUserId).list_trusted.mockResolvedValue(sdkAccesses);

        const result = await emergencyAccessService.getEmergencyAccessTrusted();

        expect(result).toHaveLength(sdkAccesses.length);
        result.forEach((access, index) => {
          expect(access).toBeInstanceOf(GranteeEmergencyAccess);
          expect(access.id).toBe(sdkAccesses[index].id);
          expect(access.granteeId).toBe(sdkAccesses[index].granteeId);
          expect(access.name).toBe(sdkAccesses[index].name);
          expect(access.status).toBe(sdkAccesses[index].status);
          expect(access.type).toBe(sdkAccesses[index].type);
        });
      });
    });

    describe("getEmergencyAccessGranted", () => {
      it("should return an empty array if no emergency access is granted", async () => {
        mockEmergencyAccessClient(mockUserId).list_granted.mockResolvedValue([]);

        const result = await emergencyAccessService.getEmergencyAccessGranted();

        expect(result).toEqual([]);
      });

      it("should return a list of granted emergency access contacts", async () => {
        const sdkAccesses = [
          createSdkGrantorEmergencyAccess(newGuid(), EmergencyAccessStatusType.Invited),
          createSdkGrantorEmergencyAccess(newGuid(), EmergencyAccessStatusType.RecoveryApproved),
        ];
        mockEmergencyAccessClient(mockUserId).list_granted.mockResolvedValue(sdkAccesses);

        const result = await emergencyAccessService.getEmergencyAccessGranted();

        expect(result).toHaveLength(sdkAccesses.length);
        result.forEach((access, index) => {
          expect(access).toBeInstanceOf(GrantorEmergencyAccess);
          expect(access.id).toBe(sdkAccesses[index].id);
          expect(access.grantorId).toBe(sdkAccesses[index].grantorId);
          expect(access.name).toBe(sdkAccesses[index].name);
          expect(access.status).toBe(sdkAccesses[index].status);
          expect(access.type).toBe(sdkAccesses[index].type);
        });
      });
    });
  });

  /** Makes the user's SDK client return a mocked `emergency_access()` client. */
  function mockEmergencyAccessClient(userId: UserId): MockProxy<EmergencyAccessClient> {
    const client = mock<EmergencyAccessClient>();
    const sdkClient = sdkService.simulate.userLogin(userId);
    (sdkClient as any).emergency_access = jest.fn().mockReturnValue(client);
    return client;
  }
});

function createMockEmergencyAccessGranteeDetails(
  id: string,
  name: string,
  status: EmergencyAccessStatusType,
): EmergencyAccessGranteeDetailsResponse {
  const emergencyAccess = new EmergencyAccessGranteeDetailsResponse({});
  emergencyAccess.id = id;
  emergencyAccess.granteeId = newGuid();
  emergencyAccess.name = name;
  emergencyAccess.type = 0;
  emergencyAccess.status = status;
  return emergencyAccess;
}

function createMockEmergencyAccessGrantorDetails(
  id: string,
  name: string,
  status: EmergencyAccessStatusType,
): EmergencyAccessGrantorDetailsResponse {
  const emergencyAccess = new EmergencyAccessGrantorDetailsResponse({});
  emergencyAccess.id = id;
  emergencyAccess.name = name;
  emergencyAccess.type = 0;
  emergencyAccess.status = status;
  return emergencyAccess;
}

function createSdkGranteeEmergencyAccess(
  id: string,
  status: EmergencyAccessStatusType,
): SdkGranteeEmergencyAccess {
  return {
    id,
    granteeId: newGuid(),
    name: "EA " + id,
    email: "grantee@example.com",
    type: EmergencyAccessType.View,
    status,
    waitTimeDays: 7,
    avatarColor: undefined,
  } as unknown as SdkGranteeEmergencyAccess;
}

function createSdkGrantorEmergencyAccess(
  id: string,
  status: EmergencyAccessStatusType,
): SdkGrantorEmergencyAccess {
  return {
    id,
    grantorId: newGuid(),
    name: "EA " + id,
    email: "grantor@example.com",
    type: EmergencyAccessType.Takeover,
    status,
    waitTimeDays: 7,
    avatarColor: undefined,
  } as unknown as SdkGrantorEmergencyAccess;
}

/** Keykeeper: a contact's list of grantors, with one entry naming its grantor. */
function grantedList(
  id: string,
  grantorId: string,
): ListResponse<EmergencyAccessGrantorDetailsResponse> {
  const entry = createMockEmergencyAccessGrantorDetails(
    id,
    "Grantor",
    EmergencyAccessStatusType.RecoveryApproved,
  );
  entry.grantorId = grantorId;
  entry.email = "grantor@example.com";
  return { data: [entry] } as ListResponse<EmergencyAccessGrantorDetailsResponse>;
}

/**
 * Keykeeper: a grantor's secure note as the server's view sends it, under the
 * grantor's user key, or with a key of its own wrapped under `itemKeyUnder`.
 */
function grantorItem(grantorKey: Uint8Array, name: string, itemKeyUnder?: Uint8Array) {
  const itemKey = itemKeyUnder == null ? null : PureCrypto.make_user_key_aes256_cbc_hmac();
  return new CipherResponse({
    object: "cipherDetails",
    id: newGuid(),
    organizationId: null,
    folderId: null,
    type: 2,
    name: PureCrypto.symmetric_encrypt_string(name, itemKey ?? grantorKey),
    notes: null,
    key: itemKey == null ? null : PureCrypto.wrap_symmetric_key(itemKey, itemKeyUnder!),
    favorite: false,
    reprompt: 0,
    edit: true,
    viewPassword: true,
    revisionDate: "2026-12-22T10:00:00.000Z",
    creationDate: "2026-12-22T10:00:00.000Z",
    deletedDate: null,
    archivedDate: null,
    organizationUseTotp: false,
    attachments: null,
    fields: null,
    passwordHistory: null,
    collectionIds: [],
    login: null,
    secureNote: { type: 0 },
  });
}
