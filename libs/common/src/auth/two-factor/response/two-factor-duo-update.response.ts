import { BaseResponse } from "../../../models/response/base.response";

import { TwoFactorDuoDetailsResponse } from "./two-factor-duo-details.response";

/**
 * Response from updating a user's Duo two factor provider data.
 */
export class TwoFactorDuoUpdateResponse extends BaseResponse {
  duo: TwoFactorDuoDetailsResponse;
  /**
   * Keykeeper: the two-step recovery code, when turning this method on made
   * it (the first method). The server keeps only its hash, so this answer is
   * the one time it's shown.
   */
  keykeeperRecoveryCode: string | null;

  constructor(response: any) {
    super(response);
    this.duo = new TwoFactorDuoDetailsResponse(this.getResponseProperty("Duo"));
    this.keykeeperRecoveryCode = this.getResponseProperty("KeykeeperRecoveryCode") ?? null;
  }
}
