import { Jsonify } from "type-fest";

import { assertNonNullish } from "@bitwarden/common/auth/utils";
import { RangeWithDefault } from "@bitwarden/common/platform/misc/range-with-default";
import { Kdf } from "@bitwarden/sdk-internal";

import { KdfType } from "../enums/kdf-type.enum";

/**
 * Represents a type safe KDF configuration.
 */
export type KdfConfig = PBKDF2KdfConfig | Argon2KdfConfig;

/**
 * Keykeeper: what's wrong with KDF settings taken from the server, in the
 * core's words (passbundle-apps `Kdf::from_prelogin`), or null. The bounds
 * are DESIGN.md's "KDF settings an account can have", which the server holds
 * every account to: PBKDF2 600,000 to 2,000,000 iterations; Argon2id 16 to
 * 1,024 MiB, 2 to 10 iterations, and a parallelism of 1 to 16. A server that
 * offered less would get a hash it could guess from far faster.
 */
export function keykeeperKdfProblem(config: KdfConfig): string | null {
  if (config.kdfType === KdfType.PBKDF2_SHA256) {
    if (!(config.iterations >= 600_000)) {
      return "PBKDF2 needs at least 600,000 iterations";
    }
    if (config.iterations > 2_000_000) {
      return "PBKDF2 allows at most 2,000,000 iterations";
    }
    return null;
  }
  if (!(config.memory >= 16 && config.memory <= 1024)) {
    return "Argon2id needs 16 to 1,024 MiB of memory";
  }
  if (!(config.iterations >= 2 && config.iterations <= 10)) {
    return "Argon2id needs 2 to 10 iterations";
  }
  if (!(config.parallelism >= 1 && config.parallelism <= 16)) {
    return "Argon2id needs a parallelism of 1 to 16";
  }
  return null;
}

/**
 * Keykeeper: the refusal of a KDF type from the server that's neither PBKDF2
 * nor Argon2id, in the core's words (passbundle-apps `Kdf::from_prelogin`,
 * `Error::NewerApp`). Such a type is refused, never taken for either.
 */
export function keykeeperUnknownKdfType(): Error {
  return new Error("This was made by a newer PassBundle app. Update this one.");
}

/** Keykeeper: refuses KDF settings from the server outside the bounds, with the core's sentence. */
export function keykeeperCheckServerKdf(config: KdfConfig): void {
  const why = keykeeperKdfProblem(config);
  if (why != null) {
    throw new Error(
      `This account's security settings are weaker than PassBundle allows (${why}). Change them in the web vault, under Settings, Security, Keys.`,
    );
  }
}

/**
 * Password-Based Key Derivation Function 2 (PBKDF2) KDF configuration.
 */
export class PBKDF2KdfConfig {
  static ITERATIONS = new RangeWithDefault(600_000, 2_000_000, 600_000);
  /** Keykeeper: the least an account can have, as the server and the core hold it. */
  static PRELOGIN_ITERATIONS_MIN = 600_000;
  kdfType: KdfType.PBKDF2_SHA256 = KdfType.PBKDF2_SHA256;

  constructor(readonly iterations: number) {
    assertNonNullish(iterations, "iterations");
  }

  static createDefault(): PBKDF2KdfConfig {
    return new PBKDF2KdfConfig(PBKDF2KdfConfig.ITERATIONS.defaultValue);
  }

  /**
   * Validates the PBKDF2 KDF configuration for updating the KDF config.
   * A Valid PBKDF2 KDF configuration has KDF iterations between the 600_000 and 2_000_000.
   */
  validateKdfConfigForSetting(): void {
    if (!PBKDF2KdfConfig.ITERATIONS.inRange(this.iterations)) {
      throw new Error(
        `PBKDF2 iterations must be between ${PBKDF2KdfConfig.ITERATIONS.min} and ${PBKDF2KdfConfig.ITERATIONS.max}`,
      );
    }
  }

  /**
   * Validates the PBKDF2 KDF configuration for pre-login. Keykeeper: the
   * bounds an account can have (600,000 to 2,000,000), not upstream's 5,000.
   */
  validateKdfConfigForPrelogin(): void {
    keykeeperCheckServerKdf(this);
  }

  static fromJSON(json: Jsonify<PBKDF2KdfConfig>): PBKDF2KdfConfig {
    return new PBKDF2KdfConfig(json.iterations);
  }

  toSdkConfig(): Kdf {
    return {
      pBKDF2: {
        iterations: this.iterations,
      },
    };
  }
}

/**
 * Argon2 KDF configuration.
 */
export class Argon2KdfConfig {
  static MEMORY = new RangeWithDefault(16, 1024, 32);
  static PARALLELISM = new RangeWithDefault(1, 16, 4);
  static ITERATIONS = new RangeWithDefault(2, 10, 6);

  static PRELOGIN_MEMORY_MIN = 16;
  static PRELOGIN_PARALLELISM_MIN = 1;
  static PRELOGIN_ITERATIONS_MIN = 2;

  kdfType: KdfType.Argon2id = KdfType.Argon2id;

  constructor(
    readonly iterations: number,
    readonly memory: number,
    readonly parallelism: number,
  ) {
    assertNonNullish(iterations, "iterations");
    assertNonNullish(memory, "memory");
    assertNonNullish(parallelism, "parallelism");
  }

  static createDefault(): Argon2KdfConfig {
    return new Argon2KdfConfig(
      Argon2KdfConfig.ITERATIONS.defaultValue,
      Argon2KdfConfig.MEMORY.defaultValue,
      Argon2KdfConfig.PARALLELISM.defaultValue,
    );
  }

  /**
   * Validates the Argon2 KDF configuration for updating the KDF config.
   * A Valid Argon2 KDF configuration has iterations between 2 and 10, memory between 16mb and 1024mb, and parallelism between 1 and 16.
   */
  validateKdfConfigForSetting(): void {
    if (!Argon2KdfConfig.ITERATIONS.inRange(this.iterations)) {
      throw new Error(
        `Argon2 iterations must be between ${Argon2KdfConfig.ITERATIONS.min} and ${Argon2KdfConfig.ITERATIONS.max}`,
      );
    }

    if (!Argon2KdfConfig.MEMORY.inRange(this.memory)) {
      throw new Error(
        `Argon2 memory must be between ${Argon2KdfConfig.MEMORY.min} MiB and ${Argon2KdfConfig.MEMORY.max} MiB`,
      );
    }

    if (!Argon2KdfConfig.PARALLELISM.inRange(this.parallelism)) {
      throw new Error(
        `Argon2 parallelism must be between ${Argon2KdfConfig.PARALLELISM.min} and ${Argon2KdfConfig.PARALLELISM.max}.`,
      );
    }
  }

  /**
   * Validates the Argon2 KDF configuration for pre-login. Keykeeper: the
   * bounds an account can have, upper ones included.
   */
  validateKdfConfigForPrelogin(): void {
    keykeeperCheckServerKdf(this);
  }

  static fromJSON(json: Jsonify<Argon2KdfConfig>): Argon2KdfConfig {
    return new Argon2KdfConfig(json.iterations, json.memory, json.parallelism);
  }

  toSdkConfig(): Kdf {
    return {
      argon2id: {
        iterations: this.iterations,
        memory: this.memory,
        parallelism: this.parallelism,
      },
    };
  }
}

export function fromSdkKdfConfig(sdkKdf: Kdf): KdfConfig {
  if ("pBKDF2" in sdkKdf) {
    return new PBKDF2KdfConfig(sdkKdf.pBKDF2.iterations);
  } else if ("argon2id" in sdkKdf) {
    return new Argon2KdfConfig(
      sdkKdf.argon2id.iterations,
      sdkKdf.argon2id.memory,
      sdkKdf.argon2id.parallelism,
    );
  } else {
    throw new Error("Unsupported KDF type");
  }
}

export const DEFAULT_KDF_CONFIG = new PBKDF2KdfConfig(PBKDF2KdfConfig.ITERATIONS.defaultValue);
