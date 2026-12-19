import { KeysResponse } from "../../../models/response/keys.response";

export class OrganizationKeysResponse extends KeysResponse {
  // Keykeeper: the organization's quantum-safe key pair (DESIGN.md,
  // "Quantum-safe encryption"): the public key, and the private form as a type
  // 2 string under the organization's key; null when it has none.
  keykeeperKemPublicKey: string | null;
  keykeeperKemPrivateKey: string | null;

  constructor(response: any) {
    super(response);
    this.keykeeperKemPublicKey = this.getResponseProperty("KeykeeperKemPublicKey") ?? null;
    this.keykeeperKemPrivateKey = this.getResponseProperty("KeykeeperKemPrivateKey") ?? null;
  }
}
