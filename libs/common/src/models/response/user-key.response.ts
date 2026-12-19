import { BaseResponse } from "./base.response";

export class UserKeyResponse extends BaseResponse {
  userId: string;
  publicKey: string;
  // Keykeeper: the account's quantum-safe public key, which organization keys
  // are wrapped to (DESIGN.md, "Quantum-safe encryption"); null when it has none.
  keykeeperKemPublicKey: string | null;

  constructor(response: any) {
    super(response);
    this.userId = this.getResponseProperty("UserId");
    this.publicKey = this.getResponseProperty("PublicKey");
    this.keykeeperKemPublicKey = this.getResponseProperty("KeykeeperKemPublicKey") ?? null;
  }
}
