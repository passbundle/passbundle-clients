import {
  MasterPasswordAuthenticationData,
  MasterPasswordUnlockData,
} from "../../../../key-management/master-password/types/master-password.types";
import { KeysRequest } from "../../../../models/request/keys.request";

import { OpenOrgInviteRequest } from "./open-org-invite.request";

export class RegisterFinishRequest {
  /**
   * Keykeeper: an invite or referral code given at sign-up, which the server
   * redeems once the account is saved (DESIGN.md, "Perks, referral codes and
   * the price lock"). Declared only, so a request without one doesn't carry
   * the field at all.
   */
  declare keykeeperCode?: string;

  // Keykeeper: the account's quantum-safe key pair, which the server requires
  // to make an account (DESIGN.md, "Quantum-safe encryption"): the public key,
  // and the private form as a type 2 string under the user key.
  keykeeperKemPublicKey?: string;
  keykeeperKemPrivateKey?: string;

  constructor(
    public email: string,
    public masterPasswordHint: string,

    public userAsymmetricKeys: KeysRequest,

    public masterPasswordAuthentication: MasterPasswordAuthenticationData,
    public masterPasswordUnlock: MasterPasswordUnlockData,

    public emailVerificationToken?: string,
    public orgSponsoredFreeFamilyPlanToken?: string,
    public acceptEmergencyAccessInviteToken?: string,
    public acceptEmergencyAccessId?: string,
    public providerInviteToken?: string,
    public providerUserId?: string,

    public salesAssistedToken?: string,

    // Direct Org Invite data (only applies on web)
    public organizationUserId?: string,
    public orgInviteToken?: string,

    // Open-org-invite data (only applies on web).
    public openOrgInvite?: OpenOrgInviteRequest,
  ) {}
}
