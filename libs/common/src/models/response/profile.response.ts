// eslint-disable-next-line no-restricted-imports
import { EncString } from "@bitwarden/legacy-crypto";

import {
  OwnPasskeyAskAgain,
  ownPasskeyAskAgainFrom,
} from "../../admin-console/keykeeper/passkey-ask-again";
import { ProfileOrganizationResponse } from "../../admin-console/models/response/profile-organization.response";
import { ProfileProviderOrganizationResponse } from "../../admin-console/models/response/profile-provider-organization.response";
import { ProfileProviderResponse } from "../../admin-console/models/response/profile-provider.response";
import { keykeeperEmailStoppedFrom } from "../../auth/keykeeper/recovery-waiting";
import { KeykeeperPlan, keykeeperPlanFrom } from "../../billing/keykeeper/keykeeper-plan";
import { PrivateKeysResponseModel } from "../../key-management/keys/response/private-keys.response";
import { UserId } from "../../types/guid";

import { BaseResponse } from "./base.response";

export class ProfileResponse extends BaseResponse {
  id: UserId;
  name: string;
  email: string;
  emailVerified: boolean;
  premiumPersonally: boolean;
  premiumFromOrganization: boolean;
  culture: string;
  twoFactorEnabled: boolean;
  key?: EncString;
  avatarColor: string;
  creationDate: string;
  // Cleanup: Can be removed after moving to accountKeys
  privateKey: string;
  // Cleanup: This should be non-optional after the server has been released for a while https://bitwarden.atlassian.net/browse/PM-21768
  accountKeys: PrivateKeysResponseModel | null = null;
  // Keykeeper: the account's quantum-safe key pair, its private form a type 2
  // string under the user key (DESIGN.md, "Quantum-safe encryption").
  keykeeperKemPublicKey: string | null = null;
  keykeeperKemPrivateKey: string | null = null;
  securityStamp: string;
  forcePasswordReset: boolean;
  usesKeyConnector: boolean;
  verifyDevices: boolean;
  /** Keykeeper: the person's own plan, for the Plan page and the plan banners. */
  keykeeperPlan: KeykeeperPlan;
  /** Keykeeper: whether they ask again before a passkey sign-in, their chosen sites encrypted. */
  keykeeperPasskeyAskAgain: OwnPasskeyAskAgain;
  /** Keykeeper: the server's notice when it stopped sending email, or null. */
  keykeeperEmailStopped: string | null = null;
  /**
   * Keykeeper: "This wasn't me" was used: the next unlock or sign-in with the
   * master password asks for a new one (KeykeeperMustChangePassword).
   */
  keykeeperMustChangePassword = false;
  /**
   * Sync data for confirmed organizations only
   */
  organizations: ProfileOrganizationResponse[] = [];
  /**
   * Sync data for accepted and confirmed organizations
   */
  organizationsNew?: ProfileOrganizationResponse[];
  providers: ProfileProviderResponse[] = [];
  providerOrganizations: ProfileProviderOrganizationResponse[] = [];

  constructor(response: any) {
    super(response);
    this.id = this.getResponseProperty("Id");
    this.name = this.getResponseProperty("Name");
    this.email = this.getResponseProperty("Email");
    this.emailVerified = this.getResponseProperty("EmailVerified");
    this.premiumPersonally = this.getResponseProperty("Premium");
    this.premiumFromOrganization = this.getResponseProperty("PremiumFromOrganization");
    this.culture = this.getResponseProperty("Culture");
    this.twoFactorEnabled = this.getResponseProperty("TwoFactorEnabled");

    const key = this.getResponseProperty("Key");
    if (key) {
      this.key = new EncString(key);
    }
    // Cleanup: This should be non-optional after the server has been released for a while https://bitwarden.atlassian.net/browse/PM-21768
    if (this.getResponseProperty("AccountKeys") != null) {
      this.accountKeys = new PrivateKeysResponseModel(this.getResponseProperty("AccountKeys"));
    }

    this.avatarColor = this.getResponseProperty("AvatarColor");
    this.creationDate = this.getResponseProperty("CreationDate");
    this.privateKey = this.getResponseProperty("PrivateKey");
    this.keykeeperKemPublicKey = this.getResponseProperty("KeykeeperKemPublicKey") ?? null;
    this.keykeeperKemPrivateKey = this.getResponseProperty("KeykeeperKemPrivateKey") ?? null;
    this.securityStamp = this.getResponseProperty("SecurityStamp");
    this.forcePasswordReset = this.getResponseProperty("ForcePasswordReset") ?? false;
    this.usesKeyConnector = this.getResponseProperty("UsesKeyConnector") ?? false;
    this.verifyDevices = this.getResponseProperty("VerifyDevices") ?? true;
    // Keykeeper: a server that doesn't say doesn't enforce plans (DESIGN.md, "Plans and billing").
    this.keykeeperPlan = keykeeperPlanFrom(this.getResponseProperty("KeykeeperPlan"));
    // Keykeeper: a server that doesn't say doesn't ask again (DESIGN.md, "Asking again before a
    // passkey sign-in (D38)").
    this.keykeeperPasskeyAskAgain = ownPasskeyAskAgainFrom(
      this.getResponseProperty("KeykeeperPasskeyAskAgain"),
    );
    this.keykeeperEmailStopped = keykeeperEmailStoppedFrom(
      this.getResponseProperty("KeykeeperEmailStopped"),
    );
    this.keykeeperMustChangePassword =
      this.getResponseProperty("KeykeeperMustChangePassword") === true;

    const organizations = this.getResponseProperty("Organizations");
    if (organizations != null) {
      this.organizations = organizations.map((o: any) => new ProfileOrganizationResponse(o));
    }
    const organizationsNew = this.getResponseProperty("OrganizationsNew");
    if (organizationsNew != null) {
      this.organizationsNew = organizationsNew.map((o: any) => new ProfileOrganizationResponse(o));
    }
    const providers = this.getResponseProperty("Providers");
    if (providers != null) {
      this.providers = providers.map((o: any) => new ProfileProviderResponse(o));
    }
    const providerOrganizations = this.getResponseProperty("ProviderOrganizations");
    if (providerOrganizations != null) {
      this.providerOrganizations = providerOrganizations.map(
        (o: any) => new ProfileProviderOrganizationResponse(o),
      );
    }
  }
}
