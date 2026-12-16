import { BaseResponse } from "../../../models/response/base.response";

import { TwoFactorYubiKeyDetailsResponse } from "./two-factor-yubi-key-details.response";

/**
 * Response from updating a user's YubiKey two factor provider data.
 */
export class TwoFactorYubiKeyUpdateResponse extends BaseResponse {
  yubiKey: TwoFactorYubiKeyDetailsResponse;
  /**
   * Keykeeper: the two-step recovery code, when turning this method on made
   * it (the first method). The server keeps only its hash, so this answer is
   * the one time it's shown.
   */
  keykeeperRecoveryCode: string | null;

  constructor(response: any) {
    super(response);
    this.yubiKey = new TwoFactorYubiKeyDetailsResponse(this.getResponseProperty("YubiKey"));
    this.keykeeperRecoveryCode = this.getResponseProperty("KeykeeperRecoveryCode") ?? null;
  }
}
