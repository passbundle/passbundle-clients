// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  KdfConfig,
  KdfType,
  keykeeperCheckServerKdf,
  keykeeperUnknownKdfType,
  PBKDF2KdfConfig,
} from "@bitwarden/legacy-crypto";

import { BaseResponse } from "../../../models/response/base.response";

export class KdfConfigResponse extends BaseResponse {
  kdfType: KdfType;
  iterations: number;
  memory?: number;
  parallelism?: number;

  constructor(response: unknown) {
    super(response);

    const kdfType = this.getResponseProperty("KdfType");
    if (kdfType == null || typeof kdfType !== "number") {
      throw new Error("KDF config response does not contain a valid KDF type");
    }
    this.kdfType = kdfType as KdfType;

    const iterations = this.getResponseProperty("Iterations");
    if (iterations == null || typeof iterations !== "number") {
      throw new Error("KDF config response does not contain a valid number of iterations");
    }
    this.iterations = iterations;

    if (this.kdfType === KdfType.Argon2id) {
      const memory = this.getResponseProperty("Memory");
      if (memory == null || typeof memory !== "number") {
        throw new Error("KDF config response does not contain a valid memory size for Argon2id");
      }
      const parallelism = this.getResponseProperty("Parallelism");
      if (parallelism == null || typeof parallelism !== "number") {
        throw new Error("KDF config response does not contain a valid parallelism for Argon2id");
      }
      this.memory = memory;
      this.parallelism = parallelism;
    }
  }

  toKdfConfig(): KdfConfig {
    let config: KdfConfig;
    switch (this.kdfType) {
      case KdfType.Argon2id:
        config = new Argon2KdfConfig(this.iterations, this.memory!, this.parallelism!);
        break;
      case KdfType.PBKDF2_SHA256:
        config = new PBKDF2KdfConfig(this.iterations);
        break;
      default:
        // Keykeeper: no other type is taken, as the core takes none.
        throw keykeeperUnknownKdfType();
    }
    // Keykeeper: KDF settings from the server, held to what an account can have.
    keykeeperCheckServerKdf(config);
    return config;
  }
}
