import { BaseResponse } from "../../../models/response/base.response";

import { TwoFactorAuthenticatorDetailsResponse } from "./two-factor-authenticator-details.response";

/**
 * Response from updating a user's authenticator (TOTP) two factor provider data.
 */
export class TwoFactorAuthenticatorUpdateResponse extends BaseResponse {
  authenticator: TwoFactorAuthenticatorDetailsResponse;
  /**
   * Keykeeper: the two-step recovery code, when turning this method on made
   * it (the first method). The server keeps only its hash, so this answer is
   * the one time it's shown.
   */
  keykeeperRecoveryCode: string | null;

  constructor(response: any) {
    super(response);
    this.authenticator = new TwoFactorAuthenticatorDetailsResponse(
      this.getResponseProperty("Authenticator"),
    );
    this.keykeeperRecoveryCode = this.getResponseProperty("KeykeeperRecoveryCode") ?? null;
  }
}
