import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { OrganizationUserApiService } from "@bitwarden/admin-console/common";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import {
  KeyService,
  KeykeeperNoOrganizationRecoveryKeyError,
  KeykeeperOrganizationKeyMismatchError,
  checkOrganizationKeyPair,
  wrapUserKeyForRecovery,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService } from "@bitwarden/legacy-crypto";

import { mockAccountInfoWith } from "../../../spec/fake-account-service";
import { OrganizationApiServiceAbstraction } from "../../admin-console/abstractions/organization/organization-api.service.abstraction";
import { OrganizationAutoEnrollStatusResponse } from "../../admin-console/models/response/organization-auto-enroll-status.response";
import { I18nService } from "../../platform/abstractions/i18n.service";
import { UserId } from "../../types/guid";
import { Account, AccountService } from "../abstractions/account.service";

import { PasswordResetEnrollmentServiceImplementation } from "./password-reset-enrollment.service.implementation";

// Keykeeper: the wrap itself is tested against the vectors in
// libs/key-management (account-recovery.spec.ts); noble's ESM doesn't load in
// this library's jest, so here it's the call that's checked.
jest.mock("@bitwarden/key-management", () => ({
  ...jest.requireActual("@bitwarden/key-management"),
  wrapUserKeyForRecovery: jest.fn(),
  checkOrganizationKeyPair: jest.fn(),
}));

/** P-384's generator, uncompressed: a point on the curve. */
const P384_GENERATOR =
  "04aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab73617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f";

/** A hybrid public key the apps take (format 1, MLKEM1024-P384, 1,668 bytes, both halves keys). */
function hybridPublicKey(): Uint8Array {
  // ML-KEM-1024's t all zeros (every coefficient below q) and rho, then
  // P-384's generator: both halves keys, so the form check takes it.
  const key = new Uint8Array(1668);
  key.set([1, 0x00, 0x51]);
  key.set(Buffer.from(P384_GENERATOR, "hex"), 3 + 1568);
  return key;
}
const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

describe("PasswordResetEnrollmentServiceImplementation", () => {
  const activeAccountSubject = new BehaviorSubject<Account | null>(null);

  let organizationApiService: MockProxy<OrganizationApiServiceAbstraction>;
  let accountService: MockProxy<AccountService>;
  let keyService: MockProxy<KeyService>;
  let encryptService: MockProxy<EncryptService>;
  let organizationUserApiService: MockProxy<OrganizationUserApiService>;
  let i18nService: MockProxy<I18nService>;
  let service: PasswordResetEnrollmentServiceImplementation;

  beforeEach(() => {
    jest.mocked(wrapUserKeyForRecovery).mockReset();
    jest.mocked(checkOrganizationKeyPair).mockReset().mockResolvedValue(undefined);
    organizationApiService = mock<OrganizationApiServiceAbstraction>();
    accountService = mock<AccountService>();
    accountService.activeAccount$ = activeAccountSubject;
    keyService = mock<KeyService>();
    // No organization keys unless a test gives some.
    keyService.orgKeys$.mockReturnValue(of({}));
    encryptService = mock<EncryptService>();
    organizationUserApiService = mock<OrganizationUserApiService>();
    i18nService = mock<I18nService>();
    service = new PasswordResetEnrollmentServiceImplementation(
      organizationApiService,
      accountService,
      keyService,
      encryptService,
      organizationUserApiService,
      i18nService,
    );
  });

  describe("enrollIfRequired", () => {
    it("should not enroll when user is already enrolled in password reset", async () => {
      const mockResponse = new OrganizationAutoEnrollStatusResponse({
        ResetPasswordEnabled: true,
        Id: "orgId",
      });
      organizationApiService.getAutoEnrollStatus.mockResolvedValue(mockResponse);

      const enrollSpy = jest.spyOn(service, "enroll");
      enrollSpy.mockResolvedValue();

      await service.enrollIfRequired("ssoId");

      expect(service.enroll).not.toHaveBeenCalled();
    });

    it("should enroll when user is not enrolled in password reset", async () => {
      const mockResponse = new OrganizationAutoEnrollStatusResponse({
        ResetPasswordEnabled: false,
        Id: "orgId",
      });
      organizationApiService.getAutoEnrollStatus.mockResolvedValue(mockResponse);

      const enrollSpy = jest.spyOn(service, "enroll");
      enrollSpy.mockResolvedValue();

      await service.enrollIfRequired("ssoId");

      expect(service.enroll).toHaveBeenCalled();
    });
  });

  describe("enroll", () => {
    it("should throw an error if the organization keys are not found", async () => {
      organizationApiService.getKeys.mockResolvedValue(null);
      i18nService.t.mockReturnValue("resetPasswordOrgKeysError");

      const result = () => service.enroll("orgId");

      await expect(result).rejects.toThrow("resetPasswordOrgKeysError");
    });

    // Keykeeper: the user key goes to the organization's quantum-safe key
    // (purpose 2, bound to the organization and the account), never to its RSA
    // key (DESIGN.md in the meta repo, "Account recovery (piece 2)").
    it("should enroll the user when no user id or key is provided", async () => {
      const organizationKey = hybridPublicKey();
      organizationApiService.getKeys.mockResolvedValue({
        publicKey: "publicKey",
        privateKey: "privateKey",
        keykeeperKemPublicKey: toB64(organizationKey),
      } as any);
      jest.mocked(wrapUserKeyForRecovery).mockResolvedValue("pq1.wrapped");

      const user1AccountInfo = mockAccountInfoWith({
        name: "Test User 1",
        email: "test1@email.com",
      });
      activeAccountSubject.next(Object.assign(user1AccountInfo, { id: "userId" as UserId }));

      const userKey = { key: "key" } as any;
      keyService.userKey$.mockReturnValue(of(userKey));

      await service.enroll("orgId");

      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
      expect(wrapUserKeyForRecovery).toHaveBeenCalledWith(
        userKey,
        "orgId",
        "userId",
        organizationKey,
      );
      expect(
        organizationUserApiService.putOrganizationUserResetPasswordEnrollment,
      ).toHaveBeenCalledWith(
        "orgId",
        "userId",
        expect.objectContaining({ resetPasswordKey: "pq1.wrapped" }),
      );
    });

    it("should enroll the user when a user id and key is provided", async () => {
      const organizationKey = hybridPublicKey();
      organizationApiService.getKeys.mockResolvedValue({
        publicKey: "publicKey",
        privateKey: "privateKey",
        keykeeperKemPublicKey: toB64(organizationKey),
      } as any);
      jest.mocked(wrapUserKeyForRecovery).mockResolvedValue("pq1.wrapped");
      const userKey = { key: "key" } as any;

      await service.enroll("orgId", "userId", userKey);

      expect(wrapUserKeyForRecovery).toHaveBeenCalledWith(
        userKey,
        "orgId",
        "userId",
        organizationKey,
      );
      expect(
        organizationUserApiService.putOrganizationUserResetPasswordEnrollment,
      ).toHaveBeenCalledWith(
        "orgId",
        "userId",
        expect.objectContaining({ resetPasswordKey: "pq1.wrapped" }),
      );
    });

    it("sends nothing for an organization without a quantum-safe key, never wrapping to its RSA key", async () => {
      for (const keykeeperKemPublicKey of [null, undefined, ""]) {
        organizationApiService.getKeys.mockResolvedValue({
          publicKey: "publicKey",
          privateKey: "privateKey",
          keykeeperKemPublicKey,
        } as any);

        await expect(
          service.enroll("orgId", "userId", { key: "key" } as any),
        ).rejects.toBeInstanceOf(KeykeeperNoOrganizationRecoveryKeyError);
      }
      expect(wrapUserKeyForRecovery).not.toHaveBeenCalled();
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
      expect(
        organizationUserApiService.putOrganizationUserResetPasswordEnrollment,
      ).not.toHaveBeenCalled();
    });

    it("sends nothing when the server's quantum-safe key isn't one", async () => {
      organizationApiService.getKeys.mockResolvedValue({
        publicKey: "publicKey",
        privateKey: "privateKey",
        // An RSA public key (SubjectPublicKeyInfo) where the hybrid key goes.
        keykeeperKemPublicKey: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA",
      } as any);

      await expect(service.enroll("orgId", "userId", { key: "key" } as any)).rejects.toThrow();
      expect(wrapUserKeyForRecovery).not.toHaveBeenCalled();
      expect(
        organizationUserApiService.putOrganizationUserResetPasswordEnrollment,
      ).not.toHaveBeenCalled();
    });

    // Keykeeper: where this account holds the organization key (an owner or
    // admin, whom the server gives the private form), the key wrapped to must
    // be the one the private form makes.
    it("checks the organization's key pair where it holds the organization key, and sends nothing on a mismatch", async () => {
      const organizationKey = hybridPublicKey();
      const keys = {
        publicKey: "publicKey",
        privateKey: "privateKey",
        keykeeperKemPublicKey: toB64(organizationKey),
        keykeeperKemPrivateKey: "2.hybrid|private|form",
      };
      organizationApiService.getKeys.mockResolvedValue(keys as any);
      const orgKey = { key: "the organization key" } as any;
      keyService.orgKeys$.mockReturnValue(of({ orgId: orgKey } as any));
      encryptService.decryptBytes.mockResolvedValue(new Uint8Array([1, 2, 3]));
      jest.mocked(wrapUserKeyForRecovery).mockResolvedValue("pq1.wrapped");

      await service.enroll("orgId", "userId", { key: "key" } as any);

      expect(checkOrganizationKeyPair).toHaveBeenCalledWith(keys, expect.any(Function));
      // Its opener opens the private form with this organization's key.
      const open = jest.mocked(checkOrganizationKeyPair).mock.calls[0][1];
      expect(Array.from((await open("2.hybrid|private|form"))!)).toEqual([1, 2, 3]);
      expect(encryptService.decryptBytes).toHaveBeenCalledWith(
        expect.objectContaining({ encryptedString: "2.hybrid|private|form" }),
        orgKey,
      );

      jest
        .mocked(checkOrganizationKeyPair)
        .mockRejectedValue(new KeykeeperOrganizationKeyMismatchError());
      organizationUserApiService.putOrganizationUserResetPasswordEnrollment.mockClear();
      jest.mocked(wrapUserKeyForRecovery).mockClear();
      await expect(service.enroll("orgId", "userId", { key: "key" } as any)).rejects.toBeInstanceOf(
        KeykeeperOrganizationKeyMismatchError,
      );
      expect(wrapUserKeyForRecovery).not.toHaveBeenCalled();
      expect(
        organizationUserApiService.putOrganizationUserResetPasswordEnrollment,
      ).not.toHaveBeenCalled();
    });

    it("has no organization key to check with for someone who isn't confirmed in it", async () => {
      organizationApiService.getKeys.mockResolvedValue({
        publicKey: "publicKey",
        privateKey: "privateKey",
        keykeeperKemPublicKey: toB64(hybridPublicKey()),
      } as any);
      jest.mocked(wrapUserKeyForRecovery).mockResolvedValue("pq1.wrapped");

      await service.enroll("orgId", "userId", { key: "key" } as any);

      expect(checkOrganizationKeyPair).not.toHaveBeenCalled();
      expect(
        organizationUserApiService.putOrganizationUserResetPasswordEnrollment,
      ).toHaveBeenCalled();
    });
  });
});
