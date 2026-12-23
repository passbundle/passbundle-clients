import { mock } from "jest-mock-extended";
import {
  BehaviorSubject,
  bufferCount,
  firstValueFrom,
  lastValueFrom,
  Observable,
  of,
  take,
  timeout,
} from "rxjs";

import { EncryptedOrganizationKeyData } from "@bitwarden/common/admin-console/models/data/encrypted-organization-key.data";
import { AccountCryptographicStateService } from "@bitwarden/common/key-management/account-cryptography/account-cryptographic-state.service";
import { USER_KEYKEEPER_HYBRID_KEY } from "@bitwarden/common/key-management/keykeeper/hybrid-key.state";
import { USER_KEY } from "@bitwarden/common/key-management/state-definitions";
import { VaultTimeoutStringType } from "@bitwarden/common/key-management/vault-timeout";
import { VAULT_TIMEOUT } from "@bitwarden/common/key-management/vault-timeout/services/vault-timeout-settings.state";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { SdkLoadService } from "@bitwarden/common/platform/abstractions/sdk/sdk-load.service";
import { StateService } from "@bitwarden/common/platform/abstractions/state.service";
import { KeySuffixOptions } from "@bitwarden/common/platform/enums";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { USER_ENCRYPTED_ORGANIZATION_KEYS } from "@bitwarden/common/platform/services/key-state/org-keys.state";
import { USER_ENCRYPTED_PROVIDER_KEYS } from "@bitwarden/common/platform/services/key-state/provider-keys.state";
import { USER_EVER_HAD_USER_KEY } from "@bitwarden/common/platform/services/key-state/user-key.state";
import { UserKeyDefinition } from "@bitwarden/common/platform/state";
import {
  makeEncString,
  makeStaticByteArray,
  makeSymmetricCryptoKey,
  FakeAccountService,
  mockAccountServiceWith,
  FakeStateProvider,
  FakeSingleUserState,
} from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import {
  CryptoFunctionService,
  CsprngArray,
  EncryptedString,
  EncryptService,
  EncString,
  SymmetricCryptoKey,
  UnsignedPublicKey,
} from "@bitwarden/legacy-crypto";
import { Measurement } from "@bitwarden/logging";
import { WrappedAccountCryptographicState } from "@bitwarden/sdk-internal";

import { BiometricsService } from "./biometrics/biometric.service";
import { DefaultKeyService } from "./key.service";
import { HybridKeyPair, HybridPurpose, wrapHybrid } from "./keykeeper/hybrid";

/**
 * Keykeeper: every RSA wrap (types 3 to 6) in any of the fake state provider's
 * states, user and global, active and derived, memory and disk: after
 * unlocking, there must be none (DESIGN.md, "The web vault, the extension, and
 * the tool": the SDK's bridge keeps its RSA wraps in memory only).
 */
async function storedRsaWraps(provider: FakeStateProvider): Promise<string[]> {
  const found: string[] = [];
  const all = provider as unknown as Record<
    "singleUser" | "activeUser" | "global" | "derived",
    { states: Map<string, { state$: Observable<unknown> }> }
  >;
  for (const kind of ["singleUser", "activeUser", "global", "derived"] as const) {
    for (const [key, state] of all[kind]?.states ?? new Map()) {
      const value = await firstValueFrom(state.state$.pipe(timeout(50))).catch(() => null);
      const text = JSON.stringify(value) ?? "";
      for (const match of text.matchAll(/"([3-6]\.[^"]*)"/g)) {
        found.push(`${kind} ${key}: ${match[1].slice(0, 12)}`);
      }
    }
  }
  return found;
}

describe("keyService", () => {
  let keyService: DefaultKeyService;

  const cryptoFunctionService = mock<CryptoFunctionService>();
  const encryptService = mock<EncryptService>();
  const platformUtilService = mock<PlatformUtilsService>();
  const logService = mock<LogService>({ startMeasurement: () => mock<Measurement>() });
  const stateService = mock<StateService>();
  const accountCryptographicStateService = mock<AccountCryptographicStateService>();
  const biometricsService = mock<BiometricsService>();
  let stateProvider: FakeStateProvider;

  const mockUserId = Utils.newGuid() as UserId;
  let accountService: FakeAccountService;

  beforeEach(async () => {
    accountService = mockAccountServiceWith(mockUserId);
    stateProvider = new FakeStateProvider(accountService);

    await stateProvider.setUserState(VAULT_TIMEOUT, VaultTimeoutStringType.Never, mockUserId);

    Object.defineProperty(SdkLoadService, "Ready", {
      value: Promise.resolve(),
      configurable: true,
    });

    keyService = new DefaultKeyService(
      cryptoFunctionService,
      encryptService,
      platformUtilService,
      logService,
      stateService,
      stateProvider,
      accountCryptographicStateService,
      biometricsService,
    );
  });

  const setUserKeyState = (userId: UserId, userKey: UserKey | null) => {
    stateProvider.singleUser.getFake(userId, USER_KEY).nextState(userKey);
  };

  afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
  });

  it("instantiates", () => {
    expect(keyService).not.toBeFalsy();
  });

  describe("hasUserKey", () => {
    let mockUserKey: UserKey;

    beforeEach(() => {
      const mockRandomBytes = new Uint8Array(64) as CsprngArray;
      mockUserKey = new SymmetricCryptoKey(mockRandomBytes) as UserKey;
    });

    test.each([null as unknown as UserId, undefined as unknown as UserId])(
      "returns false when userId is %s",
      async (userId) => {
        expect(await keyService.hasUserKey(userId)).toBe(false);
      },
    );

    it.each([true, false])("returns %s if the user key is set", async (hasKey) => {
      setUserKeyState(mockUserId, hasKey ? mockUserKey : null);
      expect(await keyService.hasUserKey(mockUserId)).toBe(hasKey);
    });
  });

  describe("userKey$", () => {
    it("does not re-emit when the same user key is written again", async () => {
      // Every emission makes cipher consumers decrypt the whole vault, e.g. after each sync.
      setUserKeyState(mockUserId, makeSymmetricCryptoKey<UserKey>(64, 0));

      const emitted: (UserKey | null)[] = [];
      const subscription = keyService.userKey$(mockUserId).subscribe((key) => emitted.push(key));
      setUserKeyState(mockUserId, makeSymmetricCryptoKey<UserKey>(64, 0));

      subscription.unsubscribe();
      expect(emitted).toHaveLength(1);
    });

    it("re-emits when the user key changes", async () => {
      setUserKeyState(mockUserId, makeSymmetricCryptoKey<UserKey>(64, 0));

      const emitted: (UserKey | null)[] = [];
      const subscription = keyService.userKey$(mockUserId).subscribe((key) => emitted.push(key));
      setUserKeyState(mockUserId, makeSymmetricCryptoKey<UserKey>(64, 1));

      subscription.unsubscribe();
      expect(emitted).toHaveLength(2);
    });
  });

  describe("everHadUserKey$", () => {
    let everHadUserKeyState: FakeSingleUserState<boolean>;

    beforeEach(() => {
      everHadUserKeyState = stateProvider.singleUser.getFake(mockUserId, USER_EVER_HAD_USER_KEY);
    });

    it("should return true when stored value is true", async () => {
      everHadUserKeyState.nextState(true);

      expect(await firstValueFrom(keyService.everHadUserKey$(mockUserId))).toBe(true);
    });

    it("should return false when stored value is false", async () => {
      everHadUserKeyState.nextState(false);

      expect(await firstValueFrom(keyService.everHadUserKey$(mockUserId))).toBe(false);
    });

    it("should return false when stored value is null", async () => {
      everHadUserKeyState.nextState(null);

      expect(await firstValueFrom(keyService.everHadUserKey$(mockUserId))).toBe(false);
    });
  });

  describe("clearStoredUserKey", () => {
    describe("input validation", () => {
      const invalidUserIdTestCases = [
        { keySuffix: KeySuffixOptions.Auto, userId: null as unknown as UserId },
        { keySuffix: KeySuffixOptions.Auto, userId: undefined as unknown as UserId },
      ];
      test.each(invalidUserIdTestCases)(
        "throws when keySuffix is $keySuffix and userId is $userId",
        async ({ keySuffix, userId }) => {
          await expect(keyService.clearStoredUserKey(userId)).rejects.toThrow("UserId is required");
        },
      );
    });

    describe("with Auto key suffix", () => {
      it("UserKeyAutoUnlock is cleared and pin keys are not cleared", async () => {
        await keyService.clearStoredUserKey(mockUserId);

        expect(stateService.setUserKeyAutoUnlock).toHaveBeenCalledWith(null, {
          userId: mockUserId,
        });
      });
    });
  });

  describe("clearKeys", () => {
    test.each([null as unknown as UserId, undefined as unknown as UserId])(
      "throws when the provided userId is %s",
      async (userId) => {
        await expect(keyService.clearKeys(userId)).rejects.toThrow("UserId is required");
      },
    );

    describe.each([USER_ENCRYPTED_ORGANIZATION_KEYS, USER_ENCRYPTED_PROVIDER_KEYS, USER_KEY])(
      "key removal",
      (key: UserKeyDefinition<unknown>) => {
        it(`clears ${key.key} for the specified user when specified`, async () => {
          const userId = "someOtherUser" as UserId;
          await keyService.clearKeys(userId);

          const encryptedOrgKeyState = stateProvider.singleUser.getFake(userId, key);
          expect(encryptedOrgKeyState.nextMock).toHaveBeenCalledTimes(1);
          expect(encryptedOrgKeyState.nextMock).toHaveBeenCalledWith(null);
        });
      },
    );
  });

  describe("userPrivateKey$", () => {
    let mockUserKey: UserKey;
    let mockUserPrivateKey: Uint8Array;
    let mockEncryptedPrivateKey: EncryptedString;

    beforeEach(() => {
      mockUserKey = makeSymmetricCryptoKey<UserKey>(64);
      mockEncryptedPrivateKey = makeEncString("encryptedPrivateKey").encryptedString!;
      mockUserPrivateKey = makeStaticByteArray(10, 1);
      setUserKeyState(mockUserId, mockUserKey);
      accountCryptographicStateService.accountCryptographicState$.mockReturnValue(
        of({ V1: { private_key: mockEncryptedPrivateKey } }),
      );
      encryptService.unwrapDecapsulationKey.mockResolvedValue(mockUserPrivateKey);
    });

    it("returns the unwrapped user private key when user key and encrypted private key are set", async () => {
      const result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));

      expect(result).toEqual(mockUserPrivateKey);
      expect(encryptService.unwrapDecapsulationKey).toHaveBeenCalledWith(
        new EncString(mockEncryptedPrivateKey),
        mockUserKey,
      );
    });

    it("emits null if unwrapping encrypted private key fails", async () => {
      encryptService.unwrapDecapsulationKey.mockImplementationOnce(() => {
        throw new Error("Unwrapping failed");
      });

      const result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));
      expect(result).toBeNull();
    });

    it("returns null if user key is not set", async () => {
      setUserKeyState(mockUserId, null);

      const result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));

      expect(result).toBeNull();
      expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
    });

    it("returns null if encrypted private key is not set", async () => {
      accountCryptographicStateService.accountCryptographicState$.mockReturnValue(of(null));

      const result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));

      expect(result).toBeNull();
      expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
    });

    it("reacts to changes in user key or encrypted private key", async () => {
      // Initial state: both set
      const accountStateSubject = new BehaviorSubject({
        V1: { private_key: mockEncryptedPrivateKey },
      } as WrappedAccountCryptographicState | null);
      accountCryptographicStateService.accountCryptographicState$.mockReturnValue(
        accountStateSubject.asObservable(),
      );

      let result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));

      expect(result).toEqual(mockUserPrivateKey);

      // Change user key to null
      setUserKeyState(mockUserId, null);

      result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));

      expect(result).toBeNull();

      // Restore user key, remove encrypted private key
      setUserKeyState(mockUserId, mockUserKey);
      accountStateSubject.next(null);

      result = await firstValueFrom(keyService.userPrivateKey$(mockUserId));

      expect(result).toBeNull();
    });
  });

  describe("cipherDecryptionKeys$", () => {
    let accountStateSubject: BehaviorSubject<WrappedAccountCryptographicState | null>;

    beforeEach(() => {
      accountStateSubject = new BehaviorSubject<WrappedAccountCryptographicState | null>(null);
      accountCryptographicStateService.accountCryptographicState$.mockReturnValue(
        accountStateSubject.asObservable(),
      );

      encryptService.unwrapDecapsulationKey.mockImplementation((encryptedPrivateKey, userKey) => {
        return Promise.resolve(fakePrivateKeyDecryption(encryptedPrivateKey, userKey));
      });
      encryptService.unwrapSymmetricKey.mockImplementation((encryptedOrgKey, providerKey) => {
        return Promise.resolve(
          new SymmetricCryptoKey(fakeOrgKeyDecryption(encryptedOrgKey, providerKey.toEncoded())),
        );
      });

      encryptService.decapsulateKeyUnsigned.mockImplementation((data, privateKey) => {
        return Promise.resolve(new SymmetricCryptoKey(fakeOrgKeyDecryption(data, privateKey)));
      });
    });

    function fakePrivateKeyDecryption(encryptedPrivateKey: EncString, key: SymmetricCryptoKey) {
      const output = new Uint8Array(64);
      output.set(encryptedPrivateKey.dataBytes);
      output.set(
        key.toEncoded().subarray(0, 64 - encryptedPrivateKey.dataBytes.length),
        encryptedPrivateKey.dataBytes.length,
      );
      return output;
    }

    function fakeOrgKeyDecryption(encryptedString: EncString, userPrivateKey: Uint8Array) {
      const output = new Uint8Array(64);
      output.set(encryptedString.dataBytes);
      output.set(
        userPrivateKey.subarray(0, 64 - encryptedString.dataBytes.length),
        encryptedString.dataBytes.length,
      );
      return output;
    }

    const org1Id = "org1" as OrganizationId;

    type UpdateKeysParams = {
      userKey: UserKey;
      encryptedPrivateKey: EncString;
      orgKeys: Record<string, EncryptedOrganizationKeyData>;
      providerKeys: Record<string, EncryptedString>;
    };

    function updateKeys(keys: Partial<UpdateKeysParams> = {}) {
      if ("userKey" in keys) {
        setUserKeyState(mockUserId, keys.userKey!);
      }

      if ("encryptedPrivateKey" in keys) {
        accountStateSubject.next({
          V1: { private_key: keys.encryptedPrivateKey!.encryptedString! },
        });
      }

      if ("orgKeys" in keys) {
        const orgKeysState = stateProvider.singleUser.getFake(
          mockUserId,
          USER_ENCRYPTED_ORGANIZATION_KEYS,
        );
        orgKeysState.nextState(keys.orgKeys!);
      }

      if ("providerKeys" in keys) {
        const providerKeysState = stateProvider.singleUser.getFake(
          mockUserId,
          USER_ENCRYPTED_PROVIDER_KEYS,
        );
        providerKeysState.nextState(keys.providerKeys!);
      }
    }

    // Keykeeper: the account's quantum-safe key pair, kept as the server sends
    // it (its private form sealed under the user key: decryptBytes opens it
    // here), and organization keys wrapped to it (DESIGN.md, "Quantum-safe
    // encryption").
    let hybridKey: HybridKeyPair;
    const orgKeyBytes = (label: string) => {
      const bytes = new Uint8Array(64);
      bytes.set(new TextEncoder().encode(label));
      return bytes;
    };
    const wrapFor = (orgId: string, label: string, userId: string = mockUserId) =>
      wrapHybrid(
        hybridKey.publicKey,
        HybridPurpose.OrganizationKey,
        [orgId, userId],
        orgKeyBytes(label),
      );
    const hasLabel = (key: SymmetricCryptoKey, label: string) =>
      new TextDecoder().decode(key.toEncoded().subarray(0, label.length)) === label;
    // Keykeeper: organization keys open from real `pq1.` wraps (noble and
    // WebCrypto), which finish on later turns of the event loop, not on the
    // next tick. Waits with real timers until there are `count` emissions,
    // then a little longer, so one that shouldn't come has time to.
    const settle = async (emitted?: unknown[], count = 0) => {
      for (let i = 0; i < 300 && emitted != null && emitted.length < count; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };

    beforeEach(async () => {
      hybridKey = await HybridKeyPair.fromSeed(new Uint8Array(32).fill(3));
      stateProvider.singleUser.getFake(mockUserId, USER_KEYKEEPER_HYBRID_KEY).nextState({
        publicKey: hybridKey.publicKeyBase64(),
        privateKey: "2.hybrid|private|form",
      });
      encryptService.decryptBytes.mockResolvedValue(hybridKey.privateForm());
    });

    it("returns decryption keys when there are no org or provider keys set", async () => {
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
      });

      const decryptionKeys = await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));

      expect(decryptionKeys).not.toBeNull();
      expect(decryptionKeys!.userKey).not.toBeNull();
      expect(decryptionKeys!.orgKeys).toEqual({});
    });

    it("returns decryption keys when there are org keys, each opened with the account's quantum-safe key", async () => {
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
        },
      });

      const decryptionKeys = await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));

      expect(decryptionKeys).not.toBeNull();
      expect(decryptionKeys!.userKey).not.toBeNull();
      expect(decryptionKeys!.orgKeys).not.toBeNull();
      expect(Object.keys(decryptionKeys!.orgKeys!)).toHaveLength(1);
      expect(hasLabel(decryptionKeys!.orgKeys![org1Id], "org1Key")).toBe(true);
      // Never RSA.
      expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();
    });

    it("never opens an organization key that isn't a quantum-safe one, the old RSA wrap included", async () => {
      const org2Id = "org2" as OrganizationId;
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        orgKeys: {
          [org1Id]: { type: "organization", key: "4.b2xkLXJzYS13cmFw" },
          [org2Id]: { type: "organization", key: await wrapFor(org2Id, "org2Key") },
        },
      });

      const decryptionKeys = await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));

      expect(Object.keys(decryptionKeys!.orgKeys!)).toEqual([org2Id]);
      expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();
    });

    it("leaves closed a wrap made for another organization or another member", async () => {
      const org2Id = "org2" as OrganizationId;
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        orgKeys: {
          // The server moved org2's wrap to org1, and gave org2 a wrap for someone else.
          [org1Id]: { type: "organization", key: await wrapFor(org2Id, "org2Key") },
          [org2Id]: { type: "organization", key: await wrapFor(org2Id, "org2Key", "someone-else") },
        },
      });

      const decryptionKeys = await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));

      expect(decryptionKeys!.orgKeys).toEqual({});
    });

    it("hands the SDK each quantum-safe organization key wrapped to the account's own RSA key, and no other", async () => {
      const rsaPublicKey = new Uint8Array([48, 1, 2, 3]);
      cryptoFunctionService.rsaExtractPublicKey.mockResolvedValue(rsaPublicKey as any);
      encryptService.encapsulateKeyUnsigned.mockResolvedValue(new EncString("4.YnJpZGdlZA=="));
      const org2Id = "org2" as OrganizationId;
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        providerKeys: {},
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
          [org2Id]: { type: "organization", key: "4.b2xkLXJzYS13cmFw" },
        },
      });

      const forSdk = await firstValueFrom(keyService.encryptedOrgKeys$(mockUserId));

      expect(Object.keys(forSdk)).toEqual([org1Id]);
      expect(forSdk[org1Id].encryptedString).toBe("4.YnJpZGdlZA==");
      expect(encryptService.encapsulateKeyUnsigned).toHaveBeenCalledTimes(1);
      const [opened, publicKey] = encryptService.encapsulateKeyUnsigned.mock.calls[0];
      expect(hasLabel(opened, "org1Key")).toBe(true);
      expect(publicKey).toBe(rsaPublicKey);
    });

    it("leaves no type 3 to 6 string in any storage after unlocking", async () => {
      cryptoFunctionService.rsaExtractPublicKey.mockResolvedValue(
        new Uint8Array([48, 1, 2, 3]) as any,
      );
      encryptService.encapsulateKeyUnsigned.mockResolvedValue(new EncString("4.YnJpZGdlZA=="));
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        providerKeys: {},
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
        },
      });

      // Both of unlocking's streams: the SDK's (which gets the RSA wrap) and the
      // vault's own.
      await firstValueFrom(keyService.encryptedOrgKeys$(mockUserId));
      await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));
      await firstValueFrom(keyService.orgKeys$(mockUserId));

      expect(encryptService.encapsulateKeyUnsigned).toHaveBeenCalled();
      expect(await storedRsaWraps(stateProvider)).toEqual([]);
    });

    it("opens no organization key without the account's quantum-safe key", async () => {
      stateProvider.singleUser.getFake(mockUserId, USER_KEYKEEPER_HYBRID_KEY).nextState(null);
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
        },
      });

      const decryptionKeys = await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));

      expect(decryptionKeys!.orgKeys).toEqual({});
    });

    it("returns decryption keys when there is an empty record for provider keys", async () => {
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
        },
        providerKeys: {},
      });

      const decryptionKeys = await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId));

      expect(decryptionKeys).not.toBeNull();
      expect(decryptionKeys!.userKey).not.toBeNull();
      expect(decryptionKeys!.orgKeys).not.toBeNull();
      expect(Object.keys(decryptionKeys!.orgKeys!)).toHaveLength(1);
      expect(hasLabel(decryptionKeys!.orgKeys![org1Id], "org1Key")).toBe(true);
    });

    it("keeps using an organization's quantum-safe key when a sync also sends one by way of a provider", async () => {
      const org2Id = "org2Id" as OrganizationId;
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
      });
      cryptoFunctionService.rsaExtractPublicKey.mockResolvedValue(new Uint8Array([48, 1]) as any);
      encryptService.encapsulateKeyUnsigned.mockResolvedValue(new EncString("4.YnJpZGdlZA=="));

      // What a sync saves (DefaultSyncService.syncProfile), from a server that
      // names a provider whose key it knows, for an organization the person is
      // in and for another one.
      const viaProvider = (id: string) =>
        ({ id, providerId: "provider1", key: makeEncString("known").encryptedString }) as any;
      await keyService.setProviderKeys(
        [{ id: "provider1", key: "4.cnNhLXdyYXA=" } as any],
        mockUserId,
      );
      await keyService.setOrgKeys(
        [{ id: org1Id, key: await wrapFor(org1Id, "org1Key") } as any],
        [viaProvider(org1Id), viaProvider(org2Id)],
        mockUserId,
      );

      const { orgKeys } = (await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId)))!;
      expect(Object.keys(orgKeys!)).toEqual([org1Id]);
      expect(hasLabel(orgKeys![org1Id], "org1Key")).toBe(true);
      const forSdk = await firstValueFrom(keyService.encryptedOrgKeys$(mockUserId));
      expect(Object.keys(forSdk)).toEqual([org1Id]);
      expect(hasLabel(encryptService.encapsulateKeyUnsigned.mock.calls[0][0], "org1Key")).toBe(
        true,
      );
      expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();
      expect(encryptService.unwrapSymmetricKey).not.toHaveBeenCalled();
      expect(await storedRsaWraps(stateProvider)).toEqual([]);
    });

    it("never opens a provider's key, or an organization's by way of one, that was kept before, and a sync drops them", async () => {
      const org2Id = "org2Id" as OrganizationId;
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
          [org2Id]: {
            type: "provider",
            key: makeEncString("provider1Key").encryptedString!,
            providerId: "provider1",
          },
        },
        providerKeys: { provider1: "4.cnNhLXdyYXA=" as EncryptedString },
      });

      const { orgKeys } = (await firstValueFrom(keyService.cipherDecryptionKeys$(mockUserId)))!;
      expect(Object.keys(orgKeys!)).toEqual([org1Id]);
      expect(await firstValueFrom(keyService.providerKeys$(mockUserId))).toBeNull();
      expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();

      await keyService.setProviderKeys([], mockUserId);
      await keyService.setOrgKeys(
        [{ id: org1Id, key: await wrapFor(org1Id, "org1Key") } as any],
        [],
        mockUserId,
      );
      const stored = (key: UserKeyDefinition<any>) =>
        firstValueFrom(stateProvider.getUserState$(key, mockUserId));
      expect(await stored(USER_ENCRYPTED_PROVIDER_KEYS)).toBeNull();
      expect(Object.keys((await stored(USER_ENCRYPTED_ORGANIZATION_KEYS))!)).toEqual([org1Id]);
    });

    it.skip("returns a stream that pays attention to updates of all data", async () => {
      jest.useFakeTimers();

      // Start listening until there have been 6 emissions
      const promise = lastValueFrom(
        keyService.cipherDecryptionKeys$(mockUserId).pipe(bufferCount(6), take(1)),
      );

      // User has their UserKey set
      const initialUserKey = makeSymmetricCryptoKey<UserKey>(64, 0);
      updateKeys({
        userKey: initialUserKey,
      });

      // Let the decryption chain settle before the next push, otherwise the outer switchMap
      // unsubscribes it and the emission never arrives
      await jest.advanceTimersByTimeAsync(0);

      // User has their private key set
      const initialPrivateKey = makeEncString("userPrivateKey");
      updateKeys({
        encryptedPrivateKey: initialPrivateKey,
      });

      await jest.advanceTimersByTimeAsync(0);

      // Current architecture requires that provider keys are set before org keys
      updateKeys({
        providerKeys: {},
      });

      await jest.advanceTimersByTimeAsync(0);

      // User has their org keys set
      updateKeys({
        orgKeys: {
          [org1Id]: { type: "organization", key: makeEncString("org1Key").encryptedString! },
        },
      });

      await jest.advanceTimersByTimeAsync(0);

      // Out of band user key update
      const updatedUserKey = makeSymmetricCryptoKey<UserKey>(64, 1);
      updateKeys({
        userKey: updatedUserKey,
      });

      const emittedValues = await promise;

      // They start with no data
      expect(emittedValues[0]).toBeNull();

      // They get their user key set
      expect(emittedValues[1]).toEqual({
        userKey: initialUserKey,
        orgKeys: null,
      });

      // Once a private key is set we will attempt org key decryption, even if org keys haven't been set
      expect(emittedValues[2]).toEqual({
        userKey: initialUserKey,
        orgKeys: {},
      });

      // Will emit again when providers alone are set, but this won't change the output until orgs are set
      expect(emittedValues[3]).toEqual({
        userKey: initialUserKey,
        orgKeys: {},
      });

      // Expect org keys to get emitted
      expect(emittedValues[4]).toEqual({
        userKey: initialUserKey,
        orgKeys: {
          [org1Id]: expect.objectContaining({ keyB64: expect.stringContaining("org1Key") }),
        },
      });

      // Expect out of band user key update
      expect(emittedValues[5]).toEqual({
        userKey: updatedUserKey,
        orgKeys: {
          [org1Id]: expect.objectContaining({ keyB64: expect.stringContaining("org1Key") }),
        },
      });

      // The org key is decrypted with the user key, so the out of band update must produce a new
      // org key rather than replaying the one decrypted with the previous user key
      expect(emittedValues[5]!.orgKeys![org1Id].keyB64).not.toEqual(
        emittedValues[4]!.orgKeys![org1Id].keyB64,
      );
    });

    it("does not re-emit when a sync rewrites identical org and provider keys", async () => {
      // Every emission makes cipher consumers decrypt the whole vault.
      const orgKeys = {
        [org1Id]: { type: "organization" as const, key: await wrapFor(org1Id, "org1Key") },
      };
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        providerKeys: {},
        orgKeys,
      });

      const emitted: unknown[] = [];
      const subscription = keyService
        .cipherDecryptionKeys$(mockUserId)
        .subscribe((keys) => emitted.push(keys));
      await settle(emitted, 1);

      updateKeys({ providerKeys: {} });
      await settle();
      updateKeys({ orgKeys: { ...orgKeys } });
      await settle();

      subscription.unsubscribe();
      expect(emitted).toHaveLength(1);
    });

    it("re-emits when an org key changes", async () => {
      updateKeys({
        userKey: makeSymmetricCryptoKey<UserKey>(64),
        encryptedPrivateKey: makeEncString("privateKey"),
        providerKeys: {},
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1Key") },
        },
      });

      const emitted: unknown[] = [];
      const subscription = keyService
        .cipherDecryptionKeys$(mockUserId)
        .subscribe((keys) => emitted.push(keys));
      await settle(emitted, 1);

      updateKeys({
        orgKeys: {
          [org1Id]: { type: "organization", key: await wrapFor(org1Id, "org1KeyB") },
        },
      });
      await settle(emitted, 2);

      subscription.unsubscribe();
      expect(emitted).toHaveLength(2);
    });
  });

  describe("userEncryptionKeyPair$", () => {
    type SetupKeysParams = {
      makeUserKey: boolean;
    };

    function setupKeys({ makeUserKey }: SetupKeysParams): UserKey | null {
      const userKeyState = stateProvider.singleUser.getFake(mockUserId, USER_KEY);
      userKeyState.nextState(null);
      const fakeUserKey = makeUserKey ? makeSymmetricCryptoKey<UserKey>(64, 1) : null;
      userKeyState.nextState(fakeUserKey);
      return fakeUserKey;
    }

    it("returns null when private key is null", async () => {
      setupKeys({ makeUserKey: false });

      keyService.userPrivateKey$ = jest.fn().mockReturnValue(new BehaviorSubject(null));
      const key = await firstValueFrom(keyService.userEncryptionKeyPair$(mockUserId));
      expect(key).toEqual(null);
    });

    it("returns null when private key is undefined", async () => {
      setupKeys({ makeUserKey: true });

      keyService.userPrivateKey$ = jest.fn().mockReturnValue(new BehaviorSubject(undefined));
      const key = await firstValueFrom(keyService.userEncryptionKeyPair$(mockUserId));
      expect(key).toEqual(null);
    });

    it("returns keys when private key is defined", async () => {
      setupKeys({ makeUserKey: false });

      keyService.userPrivateKey$ = jest.fn().mockReturnValue(new BehaviorSubject("private key"));
      cryptoFunctionService.rsaExtractPublicKey.mockResolvedValue(
        Utils.fromUtf8ToArray("public key") as UnsignedPublicKey,
      );
      const key = await firstValueFrom(keyService.userEncryptionKeyPair$(mockUserId));
      expect(key).toEqual({
        privateKey: "private key",
        publicKey: Utils.fromUtf8ToArray("public key") as UnsignedPublicKey,
      });
    });
  });

  describe("the account's quantum-safe key pair (Keykeeper)", () => {
    it("keeps the pair as the server sends it, and opens it with the user key only while unlocked", async () => {
      const pair = await HybridKeyPair.fromSeed(new Uint8Array(32).fill(9));
      await keyService.setHybridKey(pair.publicKeyBase64(), "2.sealed|hybrid|form", mockUserId);
      expect(
        await firstValueFrom(stateProvider.getUserState$(USER_KEYKEEPER_HYBRID_KEY, mockUserId)),
      ).toEqual({ publicKey: pair.publicKeyBase64(), privateKey: "2.sealed|hybrid|form" });

      setUserKeyState(mockUserId, null);
      expect(await firstValueFrom(keyService.hybridKeyPair$(mockUserId))).toBeNull();

      const userKey = makeSymmetricCryptoKey<UserKey>(64);
      encryptService.decryptBytes.mockResolvedValue(pair.privateForm());
      setUserKeyState(mockUserId, userKey);
      const opened = await firstValueFrom(keyService.hybridKeyPair$(mockUserId));
      expect(opened!.publicKeyBase64()).toBe(pair.publicKeyBase64());
      expect(encryptService.decryptBytes).toHaveBeenCalledWith(
        new EncString("2.sealed|hybrid|form"),
        userKey,
      );
    });

    it("is null when its private form doesn't open, and cleared when the server sends none", async () => {
      setUserKeyState(mockUserId, makeSymmetricCryptoKey<UserKey>(64));
      await keyService.setHybridKey("AQBR", "2.sealed|hybrid|form", mockUserId);
      encryptService.decryptBytes.mockRejectedValue(new Error("no"));
      expect(await firstValueFrom(keyService.hybridKeyPair$(mockUserId))).toBeNull();

      await keyService.setHybridKey(null, null, mockUserId);
      expect(
        await firstValueFrom(stateProvider.getUserState$(USER_KEYKEEPER_HYBRID_KEY, mockUserId)),
      ).toBeNull();
    });
  });
});
