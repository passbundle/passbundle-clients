import { BaseResponse } from "@bitwarden/common/models/response/base.response";

export class OrganizationUserBulkPublicKeyResponse extends BaseResponse {
  id: string;
  userId: string;
  key: string;
  // Keykeeper: the member's quantum-safe public key, which the organization's
  // key is wrapped to (DESIGN.md, "Quantum-safe encryption"); null when none.
  keykeeperKemPublicKey: string | null;

  constructor(response: any) {
    super(response);
    this.id = this.getResponseProperty("Id");
    this.userId = this.getResponseProperty("UserId");
    this.key = this.getResponseProperty("Key");
    this.keykeeperKemPublicKey = this.getResponseProperty("KeykeeperKemPublicKey") ?? null;
  }
}
