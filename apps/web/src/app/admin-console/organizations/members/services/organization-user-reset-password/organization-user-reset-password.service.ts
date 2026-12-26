import { Injectable } from "@angular/core";
import { firstValueFrom, map, switchMap } from "rxjs";

import {
  OrganizationUserApiService,
  OrganizationUserResetPasswordRequest,
  OrganizationUserResetPasswordWithIdRequest,
} from "@bitwarden/admin-console/common";
import { OrganizationApiServiceAbstraction } from "@bitwarden/common/admin-console/abstractions/organization/organization-api.service.abstraction";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import {
  MasterPasswordAuthenticationData,
  MasterPasswordSalt,
  MasterPasswordUnlockData,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import {
  HybridKeyPair,
  KeykeeperRecoveryKeyRefusedError,
  checkOrganizationKeyPair,
  UserKeyRotationKeyRecoveryProvider,
  KeyService,
  openRecoveryKey,
  organizationRecoveryKey,
  wrapUserKeyForRecovery,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  EncryptedString,
  EncryptService,
  EncString,
  KdfConfig,
  KdfType,
  keykeeperCheckServerKdf,
  keykeeperUnknownKdfType,
  PBKDF2KdfConfig,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { OrganizationUserResetPasswordEntry } from "./organization-user-reset-password-entry";

export type RecoverAccountRequest = {
  organizationUserId: string;
  /**
   * Keykeeper: the member's own user id, as the members list has it. The
   * recovery key opens only for that member, and the server's details must
   * be about them (DESIGN.md in the meta repo, "Account recovery (piece 2)").
   */
  userId?: string | null;
  organizationId: OrganizationId;
  resetMasterPassword: boolean;
  resetTwoFactor: boolean;
  /** Required when resetMasterPassword is true */
  newMasterPassword?: string;
  /** Required when resetMasterPassword is true */
  email?: string;
};

@Injectable({
  providedIn: "root",
})
export class OrganizationUserResetPasswordService implements UserKeyRotationKeyRecoveryProvider<
  OrganizationUserResetPasswordWithIdRequest,
  OrganizationUserResetPasswordEntry
> {
  constructor(
    private keyService: KeyService,
    private encryptService: EncryptService,
    private organizationService: OrganizationService,
    private organizationUserApiService: OrganizationUserApiService,
    private organizationApiService: OrganizationApiServiceAbstraction,
    private i18nService: I18nService,
    private accountService: AccountService,
    private masterPasswordService: MasterPasswordServiceAbstraction,
  ) {}

  /**
   * Builds a recovery key for a user to recover their account.
   *
   * @param orgId desired organization
   * @param userKey user key
   * @param trustedPublicKeys public keys of organizations that the user trusts
   * @param userId the account the key is for (Keykeeper: the wrap is bound to it)
   */
  async buildRecoveryKey(
    orgId: string,
    userKey: UserKey,
    trustedPublicKeys: Uint8Array[],
    userId: UserId,
  ): Promise<EncryptedString | undefined> {
    if (userKey == null) {
      throw new Error("User key is required for recovery.");
    }

    // Retrieve Public Key
    const orgKeys = await this.organizationApiService.getKeys(orgId);
    if (orgKeys == null) {
      throw new Error(this.i18nService.t("resetPasswordOrgKeysError"));
    }

    // Keykeeper: the organization's quantum-safe key, never its RSA key, and
    // only the one the person trusted (DESIGN.md in the meta repo, "Account
    // recovery (piece 2)").
    const publicKey = organizationRecoveryKey(orgKeys);

    if (
      !trustedPublicKeys.some(
        (key) => Utils.fromArrayToHex(key) === Utils.fromArrayToHex(publicKey),
      )
    ) {
      throw new Error("Untrusted public key");
    }

    // Where this account holds the organization key (an owner or admin, to
    // whom the server gives the private form), the key wrapped to must be the
    // one the private form makes.
    const orgKey = (await firstValueFrom(this.keyService.orgKeys$(userId)))?.[
      orgId as OrganizationId
    ];
    if (orgKey != null) {
      await checkOrganizationKeyPair(orgKeys, (sealed) =>
        this.encryptService.decryptBytes(new EncString(sealed), orgKey),
      );
    }

    return (await wrapUserKeyForRecovery(userKey, orgId, userId, publicKey)) as EncryptedString;
  }

  /**
   * Recovers an organization user's account by optionally resetting their master password
   * and/or two-step login.
   */
  async recoverAccount(request: RecoverAccountRequest): Promise<string | null> {
    const passwordData = request.resetMasterPassword
      ? await this.makeAuthAndUnlockData(request)
      : undefined;

    const organizationUserResetPasswordRequest = new OrganizationUserResetPasswordRequest(
      request.resetMasterPassword,
      request.resetTwoFactor,
      passwordData?.authenticationData,
      passwordData?.unlockData,
    );

    // Keykeeper: what the person does next, in the server's words, after
    // resetting only two-step login.
    const answer = await this.organizationUserApiService.putOrganizationUserRecoverAccount(
      request.organizationId,
      request.organizationUserId,
      organizationUserResetPasswordRequest,
    );
    return answer?.next ?? null;
  }

  async getPublicKeys(userId: UserId): Promise<OrganizationUserResetPasswordEntry[]> {
    const allOrgs = (await firstValueFrom(this.organizationService.organizations$(userId))).filter(
      (org) => org.resetPasswordEnrolled,
    );

    const entries: OrganizationUserResetPasswordEntry[] = [];
    for (const org of allOrgs) {
      const publicKey = await this.organizationApiService.getKeys(org.id);
      // Keykeeper: the organization's quantum-safe key, which the person trusts
      // and their new user key is wrapped to.
      const encodedPublicKey = organizationRecoveryKey(publicKey);
      const entry = new OrganizationUserResetPasswordEntry(org.id, encodedPublicKey, org.name);
      entries.push(entry);
    }
    return entries;
  }

  /**
   * Returns existing account recovery keys re-encrypted with the new user key.
   * @param originalUserKey the original user key
   * @param newUserKey the new user key
   * @param userId the user id
   * @throws Error if new user key is null
   * @returns a list of account recovery keys that have been re-encrypted with the new user key
   */
  async getRotatedData(
    newUserKey: UserKey,
    trustedPublicKeys: Uint8Array[],
    userId: UserId,
  ): Promise<OrganizationUserResetPasswordWithIdRequest[]> {
    if (newUserKey == null) {
      throw new Error("New user key is required for rotation.");
    }

    const allOrgs = await firstValueFrom(this.organizationService.organizations$(userId));
    if (!allOrgs) {
      throw new Error("Could not get organizations");
    }

    const requests: OrganizationUserResetPasswordWithIdRequest[] = [];
    for (const org of allOrgs) {
      // If not already enrolled, skip
      if (!org.resetPasswordEnrolled) {
        continue;
      }

      // Re-enroll - encrypt user key with organization public key
      const encryptedKey = await this.buildRecoveryKey(
        org.id,
        newUserKey,
        trustedPublicKeys,
        userId,
      );

      // Create/Execute request
      const request = new OrganizationUserResetPasswordWithIdRequest(org.id);
      request.resetPasswordKey = encryptedKey;
      request.masterPasswordHash = "ignored";

      requests.push(request);
    }
    return requests;
  }

  /** Constructs the appropriate KDF config from reset password details response. */
  private buildKdfConfig(response: {
    kdf: KdfType;
    kdfIterations: number;
    kdfMemory?: number;
    kdfParallelism?: number;
  }): KdfConfig {
    switch (response.kdf) {
      case KdfType.PBKDF2_SHA256:
        return new PBKDF2KdfConfig(response.kdfIterations);
      case KdfType.Argon2id:
        if (response.kdfMemory == null || response.kdfParallelism == null) {
          throw new Error("Invalid KDF configuration");
        }
        return new Argon2KdfConfig(
          response.kdfIterations,
          response.kdfMemory,
          response.kdfParallelism,
        );
      default:
        // Keykeeper: refused in the core's words, as the core refuses it.
        throw keykeeperUnknownKdfType();
    }
  }

  /**
   * Decrypts the user's UserKey using the organization's private key and the stored reset password key.
   *
   * Keykeeper: the organization's quantum-safe private form, opened with the
   * organization's key, opens the member's recovery key as purpose 2 for this
   * organization and member; anything else (an RSA key included) is refused
   * before anything is sent (DESIGN.md in the meta repo, "Account recovery
   * (piece 2)").
   */
  private async decryptUserKey(
    response: {
      resetPasswordKey: string;
      keykeeperKemPrivateKey: string | null;
      keykeeperUserId: string | null;
    },
    orgId: OrganizationId,
  ): Promise<UserKey> {
    const orgSymKey = await firstValueFrom(
      this.accountService.activeAccount$.pipe(
        getUserId,
        switchMap((userId) => this.keyService.orgKeys$(userId)),
        map((orgKeys) => orgKeys?.[orgId as OrganizationId] ?? null),
      ),
    );

    if (orgSymKey == null) {
      throw new Error("No org key found");
    }

    if (
      response.keykeeperKemPrivateKey == null ||
      response.keykeeperKemPrivateKey === "" ||
      response.keykeeperUserId == null ||
      response.keykeeperUserId === ""
    ) {
      throw new KeykeeperRecoveryKeyRefusedError();
    }
    let organizationPair: HybridKeyPair;
    try {
      const form = await this.encryptService.decryptBytes(
        new EncString(response.keykeeperKemPrivateKey),
        orgSymKey,
      );
      organizationPair = await HybridKeyPair.fromPrivateForm(form);
    } catch {
      throw new KeykeeperRecoveryKeyRefusedError();
    }
    const userKey = await openRecoveryKey(
      organizationPair,
      response.resetPasswordKey,
      orgId,
      response.keykeeperUserId,
    );
    return new SymmetricCryptoKey(userKey) as UserKey;
  }

  private async makeAuthAndUnlockData(request: RecoverAccountRequest): Promise<{
    authenticationData: MasterPasswordAuthenticationData;
    unlockData: MasterPasswordUnlockData;
  }> {
    const newMasterPassword = request.newMasterPassword;
    if (Utils.isNullOrWhitespace(newMasterPassword) || newMasterPassword == undefined) {
      throw new Error(this.i18nService.t("resetPasswordNewPasswordRequired"));
    }

    const email = request.email;
    if (Utils.isNullOrWhitespace(email) || email == undefined) {
      throw new Error(this.i18nService.t("emailRequired"));
    }

    const resetPasswordDetails =
      await this.organizationUserApiService.getOrganizationUserResetPasswordDetails(
        request.organizationId,
        request.organizationUserId,
      );

    if (resetPasswordDetails == null) {
      throw new Error(this.i18nService.t("resetPasswordDetailsError"));
    }

    // Keykeeper: details about anyone but the member the admin picked are
    // refused before anything is opened or sent.
    if (
      request.userId == null ||
      request.userId === "" ||
      resetPasswordDetails.keykeeperUserId !== request.userId ||
      resetPasswordDetails.organizationUserId !== request.organizationUserId
    ) {
      throw new KeykeeperRecoveryKeyRefusedError();
    }

    const kdfConfig = this.buildKdfConfig(resetPasswordDetails);
    // Keykeeper: the member's KDF settings come from the server, held to what an account can have.
    keykeeperCheckServerKdf(kdfConfig);
    const existingUserKey = await this.decryptUserKey(resetPasswordDetails, request.organizationId);

    // Prefer server-provided salt; fallback to normalized email for legacy servers
    // that don't yet return MasterPasswordSalt in the account-recovery details response.
    // TODO: PM-32059 — When salt is disconnected from email (Stage 3) we will no longer fall back to email.
    const salt: MasterPasswordSalt =
      typeof resetPasswordDetails.masterPasswordSalt === "string"
        ? (resetPasswordDetails.masterPasswordSalt as MasterPasswordSalt)
        : this.masterPasswordService.emailToSalt(email);

    const authenticationData =
      await this.masterPasswordService.makeMasterPasswordAuthenticationData(
        newMasterPassword,
        kdfConfig,
        salt,
      );

    const unlockData = await this.masterPasswordService.makeMasterPasswordUnlockData(
      newMasterPassword,
      kdfConfig,
      salt,
      existingUserKey,
    );

    return { authenticationData, unlockData };
  }
}
