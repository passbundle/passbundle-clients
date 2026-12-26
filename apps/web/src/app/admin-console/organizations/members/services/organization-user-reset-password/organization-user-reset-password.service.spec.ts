import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import {
  OrganizationUserApiService,
  OrganizationUserResetPasswordDetailsResponse,
} from "@bitwarden/admin-console/common";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { OrganizationKeysResponse } from "@bitwarden/common/admin-console/models/response/organization-keys.response";
import { OrganizationApiService } from "@bitwarden/common/admin-console/services/organization/organization-api.service";
import { FakeMasterPasswordService } from "@bitwarden/common/key-management/master-password/services/fake-master-password.service";
import {
  MasterKeyWrappedUserKey,
  MasterPasswordAuthenticationData,
  MasterPasswordAuthenticationHash,
  MasterPasswordSalt,
  MasterPasswordUnlockData,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { FakeAccountService, mockAccountServiceWith } from "@bitwarden/common/spec";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { UserKey, OrgKey } from "@bitwarden/common/types/key";
import {
  HybridKeyPair,
  KeyService,
  KeykeeperOrganizationKeyMismatchError,
  KeykeeperRecoveryKeyRefusedError,
  openRecoveryKey,
  wrapUserKeyForRecovery,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  CsprngArray,
  DEFAULT_KDF_CONFIG,
  EncryptService,
  KdfConfig,
  KdfType,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { useNodeWebCrypto } from "../../../../../keykeeper/webcrypto.spec-util";

import { OrganizationUserResetPasswordService } from "./organization-user-reset-password.service";

const mockUserKey = new SymmetricCryptoKey(new Uint8Array(64) as CsprngArray) as UserKey;

// Keykeeper: a real quantum-safe organization key pair, the member being
// recovered, and their user key wrapped to the organization (purpose 2), so
// what's tested is the wrap Recover account opens and the wrap a key change
// makes (DESIGN.md in the meta repo, "Account recovery (piece 2)").
const RECOVER_ORG_ID = "org-id";
const MEMBER_USER_ID = "member-user-id";
const memberUserKey = new Uint8Array(64).fill(3);
let organizationPair: HybridKeyPair;
let organizationPublicKey: string;
let memberRecoveryKey: string;
let mockPublicKeys: Uint8Array[];

useNodeWebCrypto();
beforeAll(async () => {
  organizationPair = await HybridKeyPair.generate();
  organizationPublicKey = organizationPair.publicKeyBase64();
  mockPublicKeys = [organizationPair.publicKey];
  memberRecoveryKey = await wrapUserKeyForRecovery(
    memberUserKey,
    RECOVER_ORG_ID,
    MEMBER_USER_ID,
    organizationPair.publicKey,
  );
});

describe("OrganizationUserResetPasswordService", () => {
  let sut: OrganizationUserResetPasswordService;

  let keyService: MockProxy<KeyService>;
  let encryptService: MockProxy<EncryptService>;
  let organizationService: MockProxy<OrganizationService>;
  let organizationUserApiService: MockProxy<OrganizationUserApiService>;
  let organizationApiService: MockProxy<OrganizationApiService>;
  let i18nService: MockProxy<I18nService>;
  const mockUserId = Utils.newGuid() as UserId;
  let accountService: FakeAccountService;
  let masterPasswordService: FakeMasterPasswordService;

  beforeAll(() => {
    keyService = mock<KeyService>();
    encryptService = mock<EncryptService>();
    organizationService = mock<OrganizationService>();
    organizationUserApiService = mock<OrganizationUserApiService>();
    organizationApiService = mock<OrganizationApiService>();
    i18nService = mock<I18nService>();
    accountService = mockAccountServiceWith(mockUserId);
    masterPasswordService = new FakeMasterPasswordService();

    sut = new OrganizationUserResetPasswordService(
      keyService,
      encryptService,
      organizationService,
      organizationUserApiService,
      organizationApiService,
      i18nService,
      accountService,
      masterPasswordService,
    );
  });

  beforeEach(() => {
    organizationService.organizations$.mockReturnValue(
      new BehaviorSubject([
        createOrganization("1", "org1", true),
        createOrganization("2", "org2", false),
      ]),
    );
    organizationApiService.getKeys.mockResolvedValue(
      new OrganizationKeysResponse({
        privateKey: "privateKey",
        publicKey: "publicKey",
        keykeeperKemPublicKey: organizationPublicKey,
      }),
    );
    // No organization keys unless a test gives some.
    keyService.orgKeys$.mockReturnValue(of({}));
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it("should be created", () => {
    expect(sut).toBeTruthy();
  });

  describe("buildRecoveryKey", () => {
    const mockOrgId = "test-org-id";

    beforeEach(() => {
      organizationApiService.getKeys.mockResolvedValue(
        new OrganizationKeysResponse({
          privateKey: "test-private-key",
          publicKey: "test-public-key",
          keykeeperKemPublicKey: organizationPublicKey,
        }),
      );
    });

    it("should return an encrypted user key", async () => {
      const encryptedString = await sut.buildRecoveryKey(
        mockOrgId,
        mockUserKey,
        mockPublicKeys,
        mockUserId,
      );
      expect(encryptedString).toBeDefined();
    });

    it("should throw an error if the organization keys are null", async () => {
      organizationApiService.getKeys.mockResolvedValue(null);
      await expect(
        sut.buildRecoveryKey(mockOrgId, mockUserKey, mockPublicKeys, mockUserId),
      ).rejects.toThrow();
    });

    it("should throw an error if the user key can't be found", async () => {
      keyService.getUserKey.mockResolvedValue(null);
      await expect(
        sut.buildRecoveryKey(mockOrgId, null, mockPublicKeys, mockUserId),
      ).rejects.toThrow();
    });

    // Keykeeper: never RSA.
    it("wraps the user key to the organization's quantum-safe key, for this organization and account", async () => {
      const wrap = await sut.buildRecoveryKey(mockOrgId, mockUserKey, mockPublicKeys, mockUserId);
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
      expect(wrap).toMatch(/^pq1\./);
      expect(
        Array.from(await openRecoveryKey(organizationPair, wrap, mockOrgId, mockUserId)),
      ).toEqual(Array.from(mockUserKey.toEncoded()));
      await expect(
        openRecoveryKey(organizationPair, wrap, mockOrgId, "another-user"),
      ).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
    });

    it("refuses an organization without a quantum-safe key, never wrapping to its RSA key", async () => {
      organizationApiService.getKeys.mockResolvedValue(
        new OrganizationKeysResponse({
          privateKey: "test-private-key",
          publicKey: "test-public-key",
        }),
      );
      await expect(
        sut.buildRecoveryKey(mockOrgId, mockUserKey, mockPublicKeys, mockUserId),
      ).rejects.toThrow();
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    });

    // Keykeeper: an owner or admin holds the organization key and gets the
    // private form, so the key wrapped to must be the one it makes.
    it("refuses an organization key that isn't the one its private form makes, where it holds the organization key", async () => {
      const orgKey = new SymmetricCryptoKey(new Uint8Array(64).fill(1)) as OrgKey;
      keyService.orgKeys$.mockReturnValue(
        of({ [mockOrgId]: orgKey } as Record<OrganizationId, OrgKey>),
      );
      encryptService.decryptBytes.mockResolvedValue(organizationPair.privateForm());
      const answer = (keykeeperKemPublicKey: string) =>
        new OrganizationKeysResponse({
          privateKey: "test-private-key",
          publicKey: "test-public-key",
          keykeeperKemPublicKey,
          keykeeperKemPrivateKey: "2.hybrid|private|form",
        });

      // Its own: wrapped.
      organizationApiService.getKeys.mockResolvedValue(answer(organizationPublicKey));
      await expect(
        sut.buildRecoveryKey(mockOrgId, mockUserKey, mockPublicKeys, mockUserId),
      ).resolves.toMatch(/^pq1\./);

      // Another, even one the person trusted: refused.
      const swapped = await HybridKeyPair.generate();
      organizationApiService.getKeys.mockResolvedValue(answer(swapped.publicKeyBase64()));
      await expect(
        sut.buildRecoveryKey(mockOrgId, mockUserKey, [swapped.publicKey], mockUserId),
      ).rejects.toBeInstanceOf(KeykeeperOrganizationKeyMismatchError);
    });

    it("should throw an error if the public key is not trusted", async () => {
      await expect(
        sut.buildRecoveryKey(mockOrgId, mockUserKey, [new Uint8Array(64)], mockUserId),
      ).rejects.toThrow();
      // The organization's RSA key, trusted, is no use either.
      await expect(
        sut.buildRecoveryKey(
          mockOrgId,
          mockUserKey,
          [Utils.fromUtf8ToArray("test-public-key")],
          mockUserId,
        ),
      ).rejects.toThrow("Untrusted public key");
    });
  });

  describe("recoverAccount", () => {
    const newMasterPassword = "new-master-password";
    const email = "user@example.com";
    const orgUserId = "org-user-id";
    const orgId = "org-id" as OrganizationId;
    const SERVER_SIDE_SALT = "server-side-salt" as MasterPasswordSalt;

    let kdfConfig: KdfConfig;
    let salt: MasterPasswordSalt;
    let authenticationData: MasterPasswordAuthenticationData;
    let unlockData: MasterPasswordUnlockData;

    /**
     * Sets up mocks needed when resetMasterPassword is true.
     *
     * @param useServerSalt when true (default), the response includes a server-provided
     *   `masterPasswordSalt`; when false, the response omits it so the email-fallback
     *   path is exercised
     */
    function setupPasswordResetMocks(useServerSalt: boolean = true) {
      kdfConfig = DEFAULT_KDF_CONFIG;

      organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
        new OrganizationUserResetPasswordDetailsResponse({
          organizationUserId: orgUserId,
          kdf: kdfConfig.kdfType,
          kdfIterations: kdfConfig.iterations,
          resetPasswordKey: memberRecoveryKey,
          encryptedPrivateKey: "test-encrypted-private-key",
          keykeeperKemPrivateKey: "2.organization-private-form",
          keykeeperUserId: MEMBER_USER_ID,
          ...(useServerSalt ? { masterPasswordSalt: SERVER_SIDE_SALT } : {}),
        }),
      );

      const mockDecryptedOrgKey = new SymmetricCryptoKey(new Uint8Array(64).fill(1)) as OrgKey;
      keyService.orgKeys$.mockReturnValue(
        of({ [orgId]: mockDecryptedOrgKey } as Record<OrganizationId, OrgKey>),
      );

      // Keykeeper: the organization's quantum-safe private form, as the
      // organization's key opens it.
      encryptService.decryptBytes.mockResolvedValue(organizationPair.privateForm());

      if (useServerSalt) {
        salt = SERVER_SIDE_SALT;
      } else {
        salt = email as MasterPasswordSalt;
        masterPasswordService.mock.emailToSalt.mockReturnValue(salt);
      }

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

      masterPasswordService.mock.makeMasterPasswordAuthenticationData.mockResolvedValue(
        authenticationData,
      );
      masterPasswordService.mock.makeMasterPasswordUnlockData.mockResolvedValue(unlockData);
    }

    describe("reset 2FA only", () => {
      it("should call putOrganizationUserRecoverAccount with resetTwoFactor: true and resetMasterPassword: false", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: false,
          resetTwoFactor: true,
        });

        expect(organizationUserApiService.putOrganizationUserRecoverAccount).toHaveBeenCalledWith(
          orgId,
          orgUserId,
          expect.objectContaining({
            resetMasterPassword: false,
            resetTwoFactor: true,
            authenticationData: undefined,
            unlockData: undefined,
          }),
        );
      });

      it("should not fetch reset password details when only resetting 2FA", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: false,
          resetTwoFactor: true,
        });

        expect(
          organizationUserApiService.getOrganizationUserResetPasswordDetails,
        ).not.toHaveBeenCalled();
      });

      it("should not perform any crypto operations when only resetting 2FA", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: false,
          resetTwoFactor: true,
        });

        expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
        expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();
        expect(encryptService.decryptBytes).not.toHaveBeenCalled();
      });
    });

    describe("reset master password only — server omits salt → email fallback", () => {
      beforeEach(() => {
        setupPasswordResetMocks(/* useServerSalt */ false);
      });

      it("makes no new master password with the member's KDF settings when they're under what an account can have", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: 0,
            kdfIterations: 100_000,
            resetPasswordKey: memberRecoveryKey,
            encryptedPrivateKey: "test-encrypted-private-key",
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
          }),
        );
        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow("This account's security settings are weaker than PassBundle allows");
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });

      it("refuses the member's KDF type when it's neither PBKDF2 nor Argon2id, in the core's words", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: 2,
            kdfIterations: 600_000,
            resetPasswordKey: memberRecoveryKey,
            encryptedPrivateKey: "test-encrypted-private-key",
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
          }),
        );
        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow("This was made by a newer PassBundle app. Update this one.");
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });

      it("should call putOrganizationUserRecoverAccount with resetMasterPassword: true and resetTwoFactor: false", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

        expect(organizationUserApiService.putOrganizationUserRecoverAccount).toHaveBeenCalledWith(
          orgId,
          orgUserId,
          expect.objectContaining({ resetMasterPassword: true, resetTwoFactor: false }),
        );
      });

      it("should derive the salt from the email and pass it to the master password helpers", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

        expect(masterPasswordService.mock.emailToSalt).toHaveBeenCalledWith(email);
        expect(
          masterPasswordService.mock.makeMasterPasswordAuthenticationData,
        ).toHaveBeenCalledWith(newMasterPassword, kdfConfig, salt);
        expect(masterPasswordService.mock.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
          newMasterPassword,
          kdfConfig,
          salt,
          expect.anything(),
        );
      });

      it("should still complete the recover-account API call with the fallback-derived data", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

        expect(organizationUserApiService.putOrganizationUserRecoverAccount).toHaveBeenCalledWith(
          orgId,
          orgUserId,
          expect.objectContaining({
            resetMasterPassword: true,
            resetTwoFactor: false,
            authenticationData,
            unlockData,
          }),
        );
      });

      it("should throw if reset password details are null", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(null);

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow();
      });

      it("should throw if org key is null", async () => {
        keyService.orgKeys$.mockReturnValue(of(null));

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow();
      });
    });

    // Keykeeper: Recover account opens the member's quantum-safe recovery key
    // with the organization's private form, for this organization and member
    // only, and refuses anything else before anything is sent (DESIGN.md in the
    // meta repo, "Account recovery (piece 2)").
    describe("the member's quantum-safe recovery key", () => {
      beforeEach(() => {
        setupPasswordResetMocks(true);
      });

      const recover = () =>
        sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

      async function detailsWith(changes: Record<string, unknown>) {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: DEFAULT_KDF_CONFIG.kdfType,
            kdfIterations: DEFAULT_KDF_CONFIG.iterations,
            resetPasswordKey: memberRecoveryKey,
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
            masterPasswordSalt: SERVER_SIDE_SALT,
            ...changes,
          }),
        );
      }

      it("opens it and sets the new master password for that user key", async () => {
        await recover();

        expect(encryptService.decryptBytes).toHaveBeenCalledWith(
          expect.objectContaining({ encryptedString: "2.organization-private-form" }),
          expect.anything(),
        );
        const userKey = masterPasswordService.mock.makeMasterPasswordUnlockData.mock.calls[0][3];
        expect(Array.from(userKey.toEncoded())).toEqual(Array.from(memberUserKey));
        expect(encryptService.unwrapDecapsulationKey).not.toHaveBeenCalled();
        expect(encryptService.decapsulateKeyUnsigned).not.toHaveBeenCalled();
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).toHaveBeenCalled();
      });

      it.each([
        ["an RSA recovery key (type 4)", { resetPasswordKey: "4.AAAA" }],
        ["a key bound to another member", { keykeeperUserId: "another-member" }],
        ["no member id", { keykeeperUserId: null }],
        ["no quantum-safe private form", { keykeeperKemPrivateKey: null }],
      ])("refuses %s, sending nothing", async (_why, changes) => {
        await detailsWith(changes);

        await expect(recover()).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
        expect(masterPasswordService.mock.makeMasterPasswordUnlockData).not.toHaveBeenCalled();
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });

      // Keykeeper: the details must be about the member the admin picked.
      it("refuses details about anyone but the member the admin picked, sending nothing", async () => {
        for (const userId of ["another-member", undefined]) {
          await expect(
            sut.recoverAccount({
              organizationUserId: orgUserId,
              userId,
              organizationId: orgId,
              resetMasterPassword: true,
              resetTwoFactor: false,
              newMasterPassword,
              email,
            }),
          ).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
        }
        await detailsWith({ organizationUserId: "another-membership" });
        await expect(recover()).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
        expect(masterPasswordService.mock.makeMasterPasswordUnlockData).not.toHaveBeenCalled();
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });

      it("refuses a key for another organization, sending nothing", async () => {
        const otherOrganization = "other-org" as OrganizationId;
        keyService.orgKeys$.mockReturnValue(
          of({
            [otherOrganization]: new SymmetricCryptoKey(new Uint8Array(64).fill(1)) as OrgKey,
          } as Record<OrganizationId, OrgKey>),
        );

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: otherOrganization,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });

      it("refuses when the organization's private form doesn't open, sending nothing", async () => {
        encryptService.decryptBytes.mockResolvedValue(null as any);

        await expect(recover()).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });

      it("refuses another organization's private form, sending nothing", async () => {
        encryptService.decryptBytes.mockResolvedValue(
          (await HybridKeyPair.generate()).privateForm(),
        );

        await expect(recover()).rejects.toBeInstanceOf(KeykeeperRecoveryKeyRefusedError);
        expect(organizationUserApiService.putOrganizationUserRecoverAccount).not.toHaveBeenCalled();
      });
    });

    describe("reset master password only — server provides salt", () => {
      beforeEach(() => {
        setupPasswordResetMocks(true);
      });

      it("should call putOrganizationUserRecoverAccount with password data and resetTwoFactor: false", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

        expect(organizationUserApiService.putOrganizationUserRecoverAccount).toHaveBeenCalledWith(
          orgId,
          orgUserId,
          expect.objectContaining({
            resetMasterPassword: true,
            resetTwoFactor: false,
            authenticationData,
            unlockData,
          }),
        );
      });

      it("should pass the server-provided salt (not the email) to the master password helpers", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

        expect(
          masterPasswordService.mock.makeMasterPasswordAuthenticationData,
        ).toHaveBeenCalledWith(newMasterPassword, kdfConfig, SERVER_SIDE_SALT);
        expect(masterPasswordService.mock.makeMasterPasswordUnlockData).toHaveBeenCalledWith(
          newMasterPassword,
          kdfConfig,
          SERVER_SIDE_SALT,
          expect.anything(),
        );
        expect(masterPasswordService.mock.emailToSalt).not.toHaveBeenCalled();
      });

      it("should throw if reset password details are null", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(null);

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow();
      });

      it("should throw if org key cannot be found", async () => {
        keyService.orgKeys$.mockReturnValue(of({} as Record<OrganizationId, OrgKey>));

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow("No org key found");
      });
    });

    describe("reset both master password and 2FA", () => {
      beforeEach(() => {
        setupPasswordResetMocks();
      });

      it("should call putOrganizationUserRecoverAccount with both flags true and password data", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: true,
          newMasterPassword,
          email,
        });

        expect(organizationUserApiService.putOrganizationUserRecoverAccount).toHaveBeenCalledWith(
          orgId,
          orgUserId,
          expect.objectContaining({
            resetMasterPassword: true,
            resetTwoFactor: true,
            authenticationData,
            unlockData,
          }),
        );
      });

      it("should fetch reset password details when resetting both", async () => {
        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: true,
          newMasterPassword,
          email,
        });

        expect(
          organizationUserApiService.getOrganizationUserResetPasswordDetails,
        ).toHaveBeenCalledWith(orgId, orgUserId);
      });
    });

    describe("validation when resetMasterPassword is true", () => {
      it("should throw when newMasterPassword is undefined", async () => {
        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            email,
          }),
        ).rejects.toThrow();

        expect(i18nService.t).toHaveBeenCalledWith("resetPasswordNewPasswordRequired");
        expect(
          organizationUserApiService.getOrganizationUserResetPasswordDetails,
        ).not.toHaveBeenCalled();
      });

      it("should throw when newMasterPassword is whitespace", async () => {
        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword: "   ",
            email,
          }),
        ).rejects.toThrow();

        expect(i18nService.t).toHaveBeenCalledWith("resetPasswordNewPasswordRequired");
      });

      it("should throw when email is undefined", async () => {
        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
          }),
        ).rejects.toThrow();

        expect(i18nService.t).toHaveBeenCalledWith("emailRequired");
        expect(
          organizationUserApiService.getOrganizationUserResetPasswordDetails,
        ).not.toHaveBeenCalled();
      });

      it("should throw when email is whitespace", async () => {
        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email: "   ",
          }),
        ).rejects.toThrow();

        expect(i18nService.t).toHaveBeenCalledWith("emailRequired");
      });
    });

    describe("KDF config", () => {
      beforeEach(() => {
        const mockDecryptedOrgKey = new SymmetricCryptoKey(new Uint8Array(64).fill(1)) as OrgKey;
        keyService.orgKeys$.mockReturnValue(
          of({ [orgId]: mockDecryptedOrgKey } as Record<OrganizationId, OrgKey>),
        );
        encryptService.decryptBytes.mockResolvedValue(organizationPair.privateForm());

        masterPasswordService.mock.makeMasterPasswordAuthenticationData.mockResolvedValue({
          salt: SERVER_SIDE_SALT,
          kdf: DEFAULT_KDF_CONFIG,
          masterPasswordAuthenticationHash:
            "masterPasswordAuthenticationHash" as MasterPasswordAuthenticationHash,
        });
        masterPasswordService.mock.makeMasterPasswordUnlockData.mockResolvedValue({
          salt: SERVER_SIDE_SALT,
          kdf: DEFAULT_KDF_CONFIG,
          masterKeyWrappedUserKey: "masterKeyWrappedUserKey" as MasterKeyWrappedUserKey,
        } as MasterPasswordUnlockData);
      });

      it("should construct an Argon2 KDF config when the response uses Argon2id", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: KdfType.Argon2id,
            kdfIterations: 3,
            kdfMemory: 64,
            kdfParallelism: 4,
            masterPasswordSalt: SERVER_SIDE_SALT,
            resetPasswordKey: memberRecoveryKey,
            encryptedPrivateKey: "test-encrypted-private-key",
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
          }),
        );

        await sut.recoverAccount({
          organizationUserId: orgUserId,
          userId: MEMBER_USER_ID,
          organizationId: orgId,
          resetMasterPassword: true,
          resetTwoFactor: false,
          newMasterPassword,
          email,
        });

        expect(
          masterPasswordService.mock.makeMasterPasswordAuthenticationData,
        ).toHaveBeenCalledWith(newMasterPassword, expect.any(Argon2KdfConfig), SERVER_SIDE_SALT);
        const passedConfig =
          masterPasswordService.mock.makeMasterPasswordAuthenticationData.mock.calls[0][1];
        expect(passedConfig).toEqual(
          expect.objectContaining({ iterations: 3, memory: 64, parallelism: 4 }),
        );
      });

      it("should throw when Argon2id config is missing kdfMemory", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: KdfType.Argon2id,
            kdfIterations: 3,
            kdfParallelism: 4,
            masterPasswordSalt: SERVER_SIDE_SALT,
            resetPasswordKey: memberRecoveryKey,
            encryptedPrivateKey: "test-encrypted-private-key",
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
          }),
        );

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow("Invalid KDF configuration");
      });

      it("should throw when Argon2id config is missing kdfParallelism", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: KdfType.Argon2id,
            kdfIterations: 3,
            kdfMemory: 64,
            masterPasswordSalt: SERVER_SIDE_SALT,
            resetPasswordKey: memberRecoveryKey,
            encryptedPrivateKey: "test-encrypted-private-key",
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
          }),
        );

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow("Invalid KDF configuration");
      });

      it("should throw when KDF type is unsupported", async () => {
        organizationUserApiService.getOrganizationUserResetPasswordDetails.mockResolvedValue(
          new OrganizationUserResetPasswordDetailsResponse({
            organizationUserId: orgUserId,
            kdf: 99 as unknown as KdfType,
            kdfIterations: 100000,
            masterPasswordSalt: SERVER_SIDE_SALT,
            resetPasswordKey: memberRecoveryKey,
            encryptedPrivateKey: "test-encrypted-private-key",
            keykeeperKemPrivateKey: "2.organization-private-form",
            keykeeperUserId: MEMBER_USER_ID,
          }),
        );

        await expect(
          sut.recoverAccount({
            organizationUserId: orgUserId,
            userId: MEMBER_USER_ID,
            organizationId: orgId,
            resetMasterPassword: true,
            resetTwoFactor: false,
            newMasterPassword,
            email,
          }),
        ).rejects.toThrow("This was made by a newer PassBundle app. Update this one.");
      });
    });
  });

  describe("getPublicKeys", () => {
    it("should return public keys for organizations that have reset password enrolled", async () => {
      const result = await sut.getPublicKeys("userId" as UserId);
      expect(result).toHaveLength(1);
    });

    it("should result should contain the correct data for the org", async () => {
      const result = await sut.getPublicKeys("userId" as UserId);
      expect(result[0].orgId).toBe("1");
      expect(result[0].orgName).toBe("org1");
      // Keykeeper: the organization's quantum-safe key, the one a key change wraps to.
      expect(Array.from(result[0].publicKey)).toEqual(Array.from(organizationPair.publicKey));
    });
  });

  describe("getRotatedData", () => {
    beforeEach(() => {
      organizationService.organizations$.mockReturnValue(
        of([createOrganization("1", "org1"), createOrganization("2", "org2")]),
      );
      organizationApiService.getKeys.mockResolvedValue(
        new OrganizationKeysResponse({
          privateKey: "test-private-key",
          publicKey: "test-public-key",
          keykeeperKemPublicKey: organizationPublicKey,
        }),
      );
    });

    it("should return all re-encrypted account recovery keys", async () => {
      const newUserKey = new Uint8Array(64).fill(9);
      const result = await sut.getRotatedData(
        new SymmetricCryptoKey(newUserKey) as UserKey,
        mockPublicKeys,
        "mockUserId" as UserId,
      );

      expect(result).toHaveLength(2);
      // Keykeeper: each the new user key, wrapped to the organization's
      // quantum-safe key for that organization and this account.
      for (const request of result) {
        expect(
          Array.from(
            await openRecoveryKey(
              organizationPair,
              request.resetPasswordKey,
              request.organizationId,
              "mockUserId",
            ),
          ),
        ).toEqual(Array.from(newUserKey));
      }
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    });

    it("throws if the new user key is null", async () => {
      await expect(
        sut.getRotatedData(null, mockPublicKeys, "mockUserId" as UserId),
      ).rejects.toThrow("New user key is required for rotation.");
    });
  });
});

function createOrganization(id: string, name: string, resetPasswordEnrolled = true): Organization {
  const org = new Organization();
  org.id = id as OrganizationId;
  org.name = name;
  org.identifier = name;
  org.isMember = true;
  org.resetPasswordEnrolled = resetPasswordEnrolled;
  return org;
}
