import { TestBed } from "@angular/core/testing";
import { firstValueFrom, of } from "rxjs";

import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { PermissionsApi } from "@bitwarden/common/admin-console/models/api/permissions.api";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ListResponse } from "@bitwarden/common/models/response/list.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { OrganizationId } from "@bitwarden/common/types/guid";
import { OrgKey } from "@bitwarden/common/types/key";
import {
  HybridKeyPair,
  HybridPurpose,
  KeyService,
  KeykeeperNoHybridKeyError,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  CsprngArray,
  EncryptService,
  EncString,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import {
  OrganizationUserConfirmRequest,
  OrganizationUserBulkConfirmRequest,
  OrganizationUserApiService,
  OrganizationUserBulkResponse,
  OrganizationUserUpdateRequest,
} from "../..";

import { DefaultOrganizationUserService } from "./default-organization-user.service";

describe("DefaultOrganizationUserService", () => {
  let service: DefaultOrganizationUserService;
  let keyService: jest.Mocked<KeyService>;
  let encryptService: jest.Mocked<EncryptService>;
  let organizationUserApiService: jest.Mocked<OrganizationUserApiService>;
  let accountService: jest.Mocked<AccountService>;
  let i18nService: jest.Mocked<I18nService>;

  const mockOrganization = new Organization();
  mockOrganization.id = "org-123" as OrganizationId;

  const mockUserId = "user-123";
  const mockRandomBytes = new Uint8Array(64) as CsprngArray;
  const mockOrgKey = new SymmetricCryptoKey(mockRandomBytes) as OrgKey;
  const mockEncryptedCollectionName = { encryptedString: "encrypted-collection-name" } as EncString;
  const mockDefaultCollectionName = "My Items";

  const setupCommonMocks = () => {
    keyService.orgKeys$.mockReturnValue(
      of({ [mockOrganization.id]: mockOrgKey } as Record<OrganizationId, OrgKey>),
    );
    encryptService.encryptString.mockResolvedValue(mockEncryptedCollectionName);
    i18nService.t.mockReturnValue(mockDefaultCollectionName);
  };

  beforeEach(() => {
    keyService = {
      orgKeys$: jest.fn(),
    } as any;

    encryptService = {
      encryptString: jest.fn(),
      encapsulateKeyUnsigned: jest.fn(),
    } as any;

    organizationUserApiService = {
      postOrganizationUserConfirm: jest.fn(),
      postOrganizationUserBulkConfirm: jest.fn(),
      restoreOrganizationUser: jest.fn(),
      restoreManyOrganizationUsers: jest.fn(),
      putOrganizationUser: jest.fn(),
    } as any;

    accountService = {
      activeAccount$: of({ id: "user-123" }),
    } as any;

    i18nService = {
      t: jest.fn(),
    } as any;

    TestBed.configureTestingModule({
      providers: [
        DefaultOrganizationUserService,
        { provide: KeyService, useValue: keyService },
        { provide: EncryptService, useValue: encryptService },
        { provide: OrganizationUserApiService, useValue: organizationUserApiService },
        { provide: AccountService, useValue: accountService },
        { provide: I18nService, useValue: i18nService },
      ],
    });

    service = new DefaultOrganizationUserService(
      keyService,
      encryptService,
      organizationUserApiService,
      accountService,
      i18nService,
    );
  });

  // Keykeeper: DESIGN.md, "Work and personal", "When no confirm made it".
  describe("keykeeperOwnFolderName", () => {
    it("is upstream's My Items name, encrypted with the organization's key, as a confirm sends it", async () => {
      setupCommonMocks();
      await expect(firstValueFrom(service.keykeeperOwnFolderName(mockOrganization))).resolves.toBe(
        "encrypted-collection-name",
      );
      expect(i18nService.t).toHaveBeenCalledWith("myItems");
      expect(encryptService.encryptString).toHaveBeenCalledWith(
        mockDefaultCollectionName,
        mockOrgKey,
      );
    });
  });

  describe("confirmUser", () => {
    // Keykeeper: the member's quantum-safe key pair (DESIGN.md, "Quantum-safe encryption").
    let member: HybridKeyPair;

    beforeEach(async () => {
      setupCommonMocks();
      organizationUserApiService.postOrganizationUserConfirm.mockReturnValue(Promise.resolve());
      member = await HybridKeyPair.fromSeed(new Uint8Array(32).fill(4));
    });

    it("should confirm a user with the organization's key wrapped to their quantum-safe key, naming the organization and them", async () => {
      await new Promise<void>((resolve, reject) =>
        service
          .confirmUser(mockOrganization, mockUserId, {
            userId: "account-of-user-123",
            keykeeperKemPublicKey: member.publicKeyBase64(),
          })
          .subscribe({ next: () => resolve(), error: reject }),
      );

      expect(i18nService.t).toHaveBeenCalledWith("myItems");
      expect(encryptService.encryptString).toHaveBeenCalledWith(
        mockDefaultCollectionName,
        mockOrgKey,
      );
      // Never RSA.
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
      const [organizationId, organizationUserId, request] =
        organizationUserApiService.postOrganizationUserConfirm.mock.calls[0];
      expect([organizationId, organizationUserId]).toEqual([mockOrganization.id, mockUserId]);
      const confirm = request as OrganizationUserConfirmRequest;
      expect(confirm.defaultUserCollectionName).toBe(mockEncryptedCollectionName.encryptedString);
      expect(confirm.key).toMatch(/^pq1\./);
      // The member opens it, for this organization and their own account only.
      const opened = await member.open(confirm.key!, HybridPurpose.OrganizationKey, [
        mockOrganization.id,
        "account-of-user-123",
      ]);
      expect(Array.from(opened)).toEqual(Array.from(mockOrgKey.toEncoded()));
      await expect(
        member.open(confirm.key!, HybridPurpose.OrganizationKey, [
          "another-org",
          "account-of-user-123",
        ]),
      ).rejects.toMatchObject({ stage: "open" });
    });

    it("refuses someone whose account has no quantum-safe key, sending nothing", async () => {
      await expect(
        new Promise<void>((resolve, reject) =>
          service
            .confirmUser(mockOrganization, mockUserId, {
              userId: "account-of-user-123",
              keykeeperKemPublicKey: null,
            })
            .subscribe({ next: () => resolve(), error: reject }),
        ),
      ).rejects.toBeInstanceOf(KeykeeperNoHybridKeyError);
      expect(organizationUserApiService.postOrganizationUserConfirm).not.toHaveBeenCalled();
      expect(encryptService.encapsulateKeyUnsigned).not.toHaveBeenCalled();
    });
  });

  describe("bulkConfirmUsers", () => {
    const mockUserIdsWithKeys = [
      { id: "user-1", key: "key-1" },
      { id: "user-2", key: "key-2" },
    ];

    const mockBulkResponse = {
      data: [
        { id: "user-1", error: null } as OrganizationUserBulkResponse,
        { id: "user-2", error: null } as OrganizationUserBulkResponse,
      ],
    } as ListResponse<OrganizationUserBulkResponse>;

    beforeEach(() => {
      setupCommonMocks();
      organizationUserApiService.postOrganizationUserBulkConfirm.mockReturnValue(
        Promise.resolve(mockBulkResponse),
      );
    });

    it("should bulk confirm users successfully", (done) => {
      service.bulkConfirmUsers(mockOrganization, mockUserIdsWithKeys).subscribe({
        next: (response) => {
          expect(i18nService.t).toHaveBeenCalledWith("myItems");

          expect(encryptService.encryptString).toHaveBeenCalledWith(
            mockDefaultCollectionName,
            mockOrgKey,
          );

          expect(organizationUserApiService.postOrganizationUserBulkConfirm).toHaveBeenCalledWith(
            mockOrganization.id,
            new OrganizationUserBulkConfirmRequest(
              mockUserIdsWithKeys,
              mockEncryptedCollectionName.encryptedString,
            ),
          );

          expect(response).toEqual(mockBulkResponse);

          done();
        },
        error: done,
      });
    });
  });

  describe("buildRestoreUserRequest", () => {
    beforeEach(() => {
      setupCommonMocks();
    });

    it("should build a restore request with encrypted collection name", (done) => {
      service.buildRestoreUserRequest(mockOrganization).subscribe({
        next: (request) => {
          expect(i18nService.t).toHaveBeenCalledWith("myItems");
          expect(encryptService.encryptString).toHaveBeenCalledWith(
            mockDefaultCollectionName,
            mockOrgKey,
          );
          expect(request).toEqual({
            defaultUserCollectionName: mockEncryptedCollectionName.encryptedString,
          });
          done();
        },
        error: done,
      });
    });
  });

  describe("restoreUser", () => {
    beforeEach(() => {
      setupCommonMocks();
      organizationUserApiService.restoreOrganizationUser.mockReturnValue(Promise.resolve());
    });

    it("should restore a user successfully", (done) => {
      service.restoreUser(mockOrganization, mockUserId).subscribe({
        next: () => {
          expect(i18nService.t).toHaveBeenCalledWith("myItems");
          expect(encryptService.encryptString).toHaveBeenCalledWith(
            mockDefaultCollectionName,
            mockOrgKey,
          );
          expect(organizationUserApiService.restoreOrganizationUser).toHaveBeenCalledWith(
            mockOrganization.id,
            mockUserId,
            {
              defaultUserCollectionName: mockEncryptedCollectionName.encryptedString,
            },
          );
          done();
        },
        error: done,
      });
    });
  });

  describe("bulkRestoreUsers", () => {
    const mockUserIds = ["user-1", "user-2"];

    const mockBulkResponse = {
      data: [
        { id: "user-1", error: null } as OrganizationUserBulkResponse,
        { id: "user-2", error: null } as OrganizationUserBulkResponse,
      ],
    } as ListResponse<OrganizationUserBulkResponse>;

    beforeEach(() => {
      setupCommonMocks();
      organizationUserApiService.restoreManyOrganizationUsers.mockReturnValue(
        Promise.resolve(mockBulkResponse),
      );
    });

    it("should bulk restore users successfully", (done) => {
      service.bulkRestoreUsers(mockOrganization, mockUserIds).subscribe({
        next: (response) => {
          expect(i18nService.t).toHaveBeenCalledWith("myItems");
          expect(encryptService.encryptString).toHaveBeenCalledWith(
            mockDefaultCollectionName,
            mockOrgKey,
          );
          expect(organizationUserApiService.restoreManyOrganizationUsers).toHaveBeenCalledWith(
            mockOrganization.id,
            expect.objectContaining({
              ids: mockUserIds,
              defaultUserCollectionName: mockEncryptedCollectionName.encryptedString,
            }),
          );
          expect(response).toEqual(mockBulkResponse);
          done();
        },
        error: done,
      });
    });
  });

  describe("updateUser", () => {
    const mockPermissions = new PermissionsApi();

    beforeEach(() => {
      organizationUserApiService.putOrganizationUser.mockReturnValue(Promise.resolve());
    });

    it.each([OrganizationUserType.Owner, OrganizationUserType.Admin])(
      "should call putOrganizationUser without encrypting a collection name for exempt type %s",
      (userType, done: jest.DoneCallback) => {
        const request = new OrganizationUserUpdateRequest({
          type: userType,
          permissions: mockPermissions,
        });

        const org = new Organization();
        org.id = mockOrganization.id;
        org.useMyItems = true;
        org.usePolicies = true;

        service.updateUser(org, mockUserId, request).subscribe({
          next: () => {
            expect(encryptService.encryptString).not.toHaveBeenCalled();
            expect(request.defaultUserCollectionName).toBeUndefined();
            expect(organizationUserApiService.putOrganizationUser).toHaveBeenCalledWith(
              org.id,
              mockUserId,
              request,
            );
            done();
          },
          error: done,
        });
      },
    );

    it.each([OrganizationUserType.User, OrganizationUserType.Custom])(
      "should encrypt the default collection name and include it in the request for non-exempt type %s when useMyItems and usePolicies are enabled",
      (userType, done: jest.DoneCallback) => {
        setupCommonMocks();
        const request = new OrganizationUserUpdateRequest({
          type: userType,
          permissions: mockPermissions,
        });

        const org = new Organization();
        org.id = mockOrganization.id;
        org.useMyItems = true;
        org.usePolicies = true;

        service.updateUser(org, mockUserId, request).subscribe({
          next: () => {
            expect(i18nService.t).toHaveBeenCalledWith("myItems");
            expect(encryptService.encryptString).toHaveBeenCalledWith(
              mockDefaultCollectionName,
              mockOrgKey,
            );
            expect(request.defaultUserCollectionName).toBe(
              mockEncryptedCollectionName.encryptedString,
            );
            expect(organizationUserApiService.putOrganizationUser).toHaveBeenCalledWith(
              org.id,
              mockUserId,
              request,
            );
            done();
          },
          error: done,
        });
      },
    );

    it.each([OrganizationUserType.User, OrganizationUserType.Custom])(
      "should not encrypt the default collection name for non-exempt type %s when useMyItems or usePolicies is disabled",
      (userType, done: jest.DoneCallback) => {
        const request = new OrganizationUserUpdateRequest({
          type: userType,
          permissions: mockPermissions,
        });

        const org = new Organization();
        org.id = mockOrganization.id;
        org.useMyItems = false;
        org.usePolicies = true;

        service.updateUser(org, mockUserId, request).subscribe({
          next: () => {
            expect(encryptService.encryptString).not.toHaveBeenCalled();
            expect(request.defaultUserCollectionName).toBeUndefined();
            expect(organizationUserApiService.putOrganizationUser).toHaveBeenCalledWith(
              org.id,
              mockUserId,
              request,
            );
            done();
          },
          error: done,
        });
      },
    );
  });
});
