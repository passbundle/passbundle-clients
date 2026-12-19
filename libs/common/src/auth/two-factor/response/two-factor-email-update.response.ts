import { BaseResponse } from "../../../models/response/base.response";

import { TwoFactorEmailDetailsResponse } from "./two-factor-email-details.response";

/**
 * Response from updating a user's email two factor provider data.
 */
export class TwoFactorEmailUpdateResponse extends BaseResponse {
  email: TwoFactorEmailDetailsResponse;
  /**
   * Keykeeper: the two-step recovery code, when turning this method on made
   * it (the first method). The server keeps only its hash, so this answer is
   * the one time it's shown.
   */
  keykeeperRecoveryCode: string | null;

  constructor(response: any) {
    super(response);
    this.email = new TwoFactorEmailDetailsResponse(this.getResponseProperty("Email"));
    this.keykeeperRecoveryCode = this.getResponseProperty("KeykeeperRecoveryCode") ?? null;
  }
}
