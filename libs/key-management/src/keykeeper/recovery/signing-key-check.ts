// Keykeeper: registering and comparing the user key's signing key at every
// unlock with the master password (DESIGN.md, "What the server stores and
// answers", "The user key's signing key"). Sign-up cannot carry the key
// because its derivation takes the account's id, which the server makes at
// sign-up. At the first unlock with the master password, and at every later
// one when the stored key (`keykeeperSigningKey` on the profile) is missing or
// differs from the one derived from the user key here, this device proves it
// holds the user key over a fresh challenge and registers its public key with
// the master password's hash.
//
// An unlock without the master password (PIN, biometrics, single sign-on, a
// device approval) sends nothing, because registering needs the master
// password's hash. Any failure is logged without secrets and retried at the
// next unlock, so an unlock never waits on or fails for this check.

import { firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";

import { KdfConfigService } from "../../abstractions/kdf-config.service";
import { KeyService } from "../../abstractions/key.service";

import { fromB64Strict, toB64 } from "./bytes";
import { registerHash, signUserKeyProof, userKeySigningKey } from "./user-key-signing";

/** What checking or registering the user key's signing key came to. */
export type SigningKeyCheckOutcome = "nothing" | "same" | "registered" | "failed";

const hexOf = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * Reads a server refusal or local error sentence without dumping raw objects.
 * Follows the server's error shapes (`message` or `error_description`, falling
 * back to `ErrorModel.Message` / `errorModel.message`).
 */
function errorReason(error: unknown): string {
  if (error instanceof ErrorResponse) {
    const single = nonEmptyString(error.getSingleMessage());
    if (single != null) {
      return single;
    }
  }
  if (error != null && typeof error === "object") {
    const body = error as {
      message?: unknown;
      Message?: unknown;
      error_description?: unknown;
      ErrorModel?: { Message?: unknown } | null;
      errorModel?: { message?: unknown } | null;
    };
    const direct =
      nonEmptyString(body.message) ??
      nonEmptyString(body.error_description) ??
      nonEmptyString(body.ErrorModel?.Message) ??
      nonEmptyString(body.errorModel?.message) ??
      nonEmptyString(body.Message);
    if (direct != null) {
      return direct;
    }
  }
  if (typeof error === "string" && error.trim() !== "") {
    return error.trim();
  }
  return "request failed";
}

function scrubSecrets(text: string, secrets: (string | null | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === "string" && secret !== "") {
      out = out.split(secret).join("[redacted]");
    }
  }
  return out;
}

export class KeykeeperSigningKeyCheck {
  /** The check in progress for each account, so concurrent calls share one run. */
  private readonly running = new Map<UserId, Promise<SigningKeyCheckOutcome>>();

  constructor(
    private readonly apiService: ApiService,
    private readonly keyService: KeyService,
    private readonly masterPasswordService: MasterPasswordServiceAbstraction,
    private readonly kdfConfigService: KdfConfigService,
    private readonly logService: LogService,
  ) {}

  /**
   * Compares the account's stored signing public key with the one derived from
   * its user key, and registers this device's when the server has none or a
   * different one. Never throws.
   */
  check(userId: UserId, masterPassword: string | null): Promise<SigningKeyCheckOutcome> {
    if (masterPassword == null || masterPassword === "" || !userId) {
      return Promise.resolve("nothing");
    }
    const existing = this.running.get(userId);
    if (existing != null) {
      return existing;
    }
    const run = this.checkOnce(userId, masterPassword).finally(() => {
      if (this.running.get(userId) === run) {
        this.running.delete(userId);
      }
    });
    this.running.set(userId, run);
    return run;
  }

  private async checkOnce(userId: UserId, masterPassword: string): Promise<SigningKeyCheckOutcome> {
    const secrets: (string | null | undefined)[] = [masterPassword];
    try {
      const userKey = await firstValueFrom(this.keyService.userKey$(userId), {
        defaultValue: null,
      });
      if (userKey == null) {
        return "nothing";
      }
      const userKeyBytes = userKey.toEncoded();
      secrets.push(toB64(userKeyBytes), hexOf(userKeyBytes));

      const { privateKey, publicKey } = await userKeySigningKey(userKeyBytes, userId);
      const derivedPublicKey = toB64(publicKey);
      secrets.push(toB64(privateKey), hexOf(privateKey), derivedPublicKey, hexOf(publicKey));

      const profile: unknown = await this.apiService.send(
        "GET",
        "/accounts/profile",
        null,
        true,
        true,
      );
      if (profile == null || typeof profile !== "object") {
        throw new Error("The server didn't return a profile.");
      }
      const rawStored =
        "keykeeperSigningKey" in profile
          ? (profile as { keykeeperSigningKey?: unknown }).keykeeperSigningKey
          : (profile as { KeykeeperSigningKey?: unknown }).KeykeeperSigningKey;
      if (rawStored !== undefined && rawStored !== null && typeof rawStored !== "string") {
        throw new Error("The profile's signing key wasn't a string or null.");
      }
      const storedKey = rawStored ?? null;
      if (storedKey === derivedPublicKey) {
        return "same";
      }

      const kdf = await this.kdfConfigService.getKdfConfig(userId);
      if (kdf == null) {
        throw new Error("No KDF settings for this account.");
      }
      const salt = await firstValueFrom(this.masterPasswordService.saltForUser$(userId), {
        defaultValue: null,
      });
      if (salt == null || salt === "") {
        throw new Error("No master password salt for this account.");
      }
      const authData = await this.masterPasswordService.makeMasterPasswordAuthenticationData(
        masterPassword,
        kdf,
        salt,
      );
      const masterPasswordHash = authData?.masterPasswordAuthenticationHash ?? null;
      secrets.push(masterPasswordHash);
      if (typeof masterPasswordHash !== "string" || masterPasswordHash === "") {
        throw new Error("No master password hash was made.");
      }

      const challengeResponse: unknown = await this.apiService.send(
        "POST",
        "/keykeeper/user-key-signing-key/challenge",
        null,
        true,
        true,
      );
      const challenge =
        challengeResponse != null && typeof challengeResponse === "object"
          ? (challengeResponse as { challenge?: unknown }).challenge
          : null;
      if (typeof challenge !== "string" || challenge === "") {
        throw new Error("The server didn't return a challenge.");
      }
      const challengeBytes = fromB64Strict(challenge);
      if (challengeBytes == null) {
        throw new Error("The server's challenge wasn't standard base64.");
      }

      const signature = await signUserKeyProof(
        privateKey,
        "register",
        userId,
        challengeBytes,
        await registerHash(publicKey),
      );
      secrets.push(signature);

      await this.apiService.send(
        "PUT",
        "/keykeeper/user-key-signing-key",
        {
          masterPasswordHash,
          publicKey: derivedPublicKey,
          challenge,
          signature,
        },
        true,
        true,
      );
      return "registered";
    } catch (e) {
      const reason = scrubSecrets(errorReason(e), secrets);
      this.logService.warning(`Keykeeper: couldn't check the user key's signing key: ${reason}`);
      return "failed";
    }
  }
}
