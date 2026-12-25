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
  // Keykeeper: the name typed where an invitation's sign-up ends, if any: the
  // form that asks for one comes before it, and an invitation skips it.
  keykeeperName?: string;

  // Keykeeper: personal sign-up's choice from "If you forget your master
  // password" (DESIGN.md, "Strict: no way back (D54)" and "The recovery code
  // (D47.1)"): either the recovery code's proof hash and wrapped user key, or
  // Strict with neither. Sent only when set.
  keykeeperRecoveryCodeProofHash?: string;
  keykeeperRecoveryCodeWrap?: string;
  keykeeperStrict?: boolean;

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
