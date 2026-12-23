import {
  MasterPasswordAuthenticationData,
  MasterPasswordUnlockData,
} from "../../../../key-management/master-password/types/master-password.types";
import { KeysRequest } from "../../../../models/request/keys.request";
import { KeykeeperFamilySignUp } from "../../../keykeeper/family-sign-up";

import { OpenOrgInviteRequest } from "./open-org-invite.request";

export class RegisterFinishRequest {
  // Keykeeper: the account's quantum-safe key pair, which the server requires
  // to make an account (DESIGN.md, "Quantum-safe encryption"): the public key,
  // and the private form as a type 2 string under the user key.
  keykeeperKemPublicKey?: string;
  keykeeperKemPrivateKey?: string;
  // Keykeeper: a family's invite link, the same as the first step's
  // (RegisterSendVerificationEmailRequest).
  keykeeperFamilyLink?: KeykeeperFamilySignUp;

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
