import { UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import { EncString } from "@bitwarden/legacy-crypto";

import { PasswordInputResult } from "../../input-password/password-input-result";

// Keykeeper: personal sign-up's recovery code and the user key made with it
// (DESIGN.md, "The recovery code (D47.1)"), or Strict with no recovery code
// (DESIGN.md, "Strict: no way back (D54)").
export type KeykeeperRegistrationRecoveryCode = {
  userKey: UserKey;
  encryptedUserKey: EncString;
  proofHash: string;
  wrap: string;
};

export type KeykeeperRegistrationFinishOptions =
  { recoveryCode: KeykeeperRegistrationRecoveryCode } | { strict: true };

export abstract class RegistrationFinishService {
  /**
   * Finishes the registration process by creating a new user account.
   *
   * @param email The email address of the user.
   * @param passwordInputResult The password input result.
   * @param emailVerificationToken The optional email verification token. Not present in emailed invite scenarios (ex: org invite).
   * @param orgSponsoredFreeFamilyPlanToken The optional org sponsored free family plan token.
   * @param acceptEmergencyAccessInviteToken The optional accept emergency access invite token.
   * @param emergencyAccessId The optional emergency access id which is required to validate the emergency access invite token.
   * @param providerInviteToken The optional provider invite token.
   * @param providerUserId The optional provider user id which is required to validate the provider invite token.
   * @param salesAssistedToken The optional sales-assisted trial token. Only present in sales-assisted scenarios.
   * @param keykeeper Keykeeper: personal sign-up's recovery code (with the user key it wraps) or Strict.
   * @param keykeeperName Keykeeper: the name typed where an invitation's sign-up ends, if any.
   * @returns a promise which resolves upon a successful account creation.
   */
  abstract finishRegistration(
    email: string,
    passwordInputResult: PasswordInputResult,
    emailVerificationToken?: string,
    orgSponsoredFreeFamilyPlanToken?: string,
    acceptEmergencyAccessInviteToken?: string,
    emergencyAccessId?: string,
    providerInviteToken?: string,
    providerUserId?: string,
    salesAssistedToken?: string,
    // Keykeeper: personal sign-up's recovery code or Strict choice.
    keykeeper?: KeykeeperRegistrationFinishOptions,
    keykeeperName?: string,
  ): Promise<void>;
}
