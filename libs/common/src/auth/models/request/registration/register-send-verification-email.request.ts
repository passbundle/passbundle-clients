import { KeykeeperFamilySignUp } from "../../../keykeeper/family-sign-up";

import { RegisterStartOpenOrgInviteRequest } from "./register-start-open-org-invite.request";

export class RegisterSendVerificationEmailRequest {
  // Keykeeper: a family's invite link, with which the account is made only
  // with its place in that family, on a server that isn't taking new
  // accounts too (DESIGN.md, "A family's invite link", "Signing up with the
  // link").
  keykeeperFamilyLink?: KeykeeperFamilySignUp;

  constructor(
    public email: string,
    public name: string,
    public receiveMarketingEmails: boolean,
    /**
     * Present when the registrant reached this flow from an open-org-invite link. Carries
     * data required to identify the invite on the server plus the sealed data blob echoed
     * to the verification-email URL so the invite can be reconstituted after crossing the
     * tab-boundary.
     */
    public openOrgInvite?: RegisterStartOpenOrgInviteRequest,
  ) {}
}
