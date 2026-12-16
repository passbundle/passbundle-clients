import { BaseResponse } from "../../../models/response/base.response";

import { TwoFactorWebAuthnDetailsResponse } from "./two-factor-web-authn-details.response";

/**
 * Response from updating a user's WebAuthn (FIDO2) two factor provider data.
 */
export class TwoFactorWebAuthnUpdateResponse extends BaseResponse {
  webAuthn: TwoFactorWebAuthnDetailsResponse;
  /**
   * Keykeeper: the two-step recovery code, when turning this method on made
   * it (the first method). The server keeps only its hash, so this answer is
   * the one time it's shown.
   */
  keykeeperRecoveryCode: string | null;

  constructor(response: any) {
    super(response);
    this.webAuthn = new TwoFactorWebAuthnDetailsResponse(this.getResponseProperty("WebAuthn"));
    this.keykeeperRecoveryCode = this.getResponseProperty("KeykeeperRecoveryCode") ?? null;
  }
}
