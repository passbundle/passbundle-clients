// Keykeeper: what a key change carries for getting back in (DESIGN.md, "The
// recovery code (D47.1)", "A key change makes a new code" (R1), and "The user
// key's signing key", "A key change carries the new one" (H3)). Upstream's key
// change makes a new user key and sends everything under it in one request;
// this adds two things to that request, so the server saves them in the key
// change's own transaction ("Key changes and imports: everything or nothing"):
//
// - A new recovery code for the new user key, when the account has a code and
//   isn't Strict: the same sheet and two-word check sign-up shows, before
//   anything is sent, then its proof hash and wrap. The old sheet stops
//   working once the change is saved. With the code turned off, or Strict on,
//   nothing is asked and no code is sent.
// - The new user key's signing public key, with its "register" signature over
//   a challenge this device fetches just before sending, always. The next
//   unlock's KeykeeperSigningKeyCheck then finds the stored key the same.
//
// Closing the sheet stops the key change: nothing is sent, and the error says
// so in plain words.

import { inject, Injectable } from "@angular/core";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { Account } from "@bitwarden/common/auth/abstractions/account.service";
import { fetchKeykeeperSecondStepConfig } from "@bitwarden/common/auth/keykeeper/second-step-config";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { UserKey } from "@bitwarden/common/types/key";
import { DialogService } from "@bitwarden/components";
import { registerHash, signUserKeyProof, userKeySigningKey } from "@bitwarden/key-management";

import { KeykeeperKeyChangeCodeDialogComponent } from "./key-change-code-dialog.component";

/** What `keykeeperRecovery` carries in the key change's request. */
export type KeykeeperKeyChangeRecoveryData = {
  /** The new code's proof hash, only when the account keeps a code. */
  recoveryCodeProofHash?: string;
  /** The new user key under the new code's wrap key, with the proof hash. */
  recoveryCodeWrap?: string;
  /** The new user key's signing public key (97 bytes, standard base64). */
  signingKey: string;
  /** The challenge from `POST /api/keykeeper/user-key-signing-key/challenge`, as given. */
  challenge: string;
  /** The new key's "register" signature over the challenge and the public key's hash. */
  signature: string;
};

/** The person closed the new recovery code's sheet, so the key change stopped before anything was sent. */
export class KeykeeperKeyChangeStoppedError extends Error {}

/** Whether a profile (`GET /api/accounts/profile`) says the account keeps a code a key change must replace. */
export function keyChangeAsksForCode(profile: unknown): boolean {
  if (profile == null || typeof profile !== "object") {
    throw new Error("The server didn't return a profile.");
  }
  const p = profile as Record<string, unknown>;
  const hasCode = (p.keykeeperRecoveryCode ?? p.KeykeeperRecoveryCode) === true;
  const strict = (p.keykeeperStrict ?? p.KeykeeperStrict) === true;
  return hasCode && !strict;
}

const CHALLENGE_BYTES = 32;

@Injectable({ providedIn: "root" })
export class KeykeeperKeyChangeRecovery {
  private readonly apiService = inject(ApiService);
  private readonly dialogService = inject(DialogService);
  private readonly i18nService = inject(I18nService);

  /**
   * What the key change to `newUserKey` carries for getting back in. Shows the
   * new recovery code's sheet first where the account keeps a code, and
   * throws KeykeeperKeyChangeStoppedError when the person closes it.
   */
  async forNewKey(user: Account, newUserKey: UserKey): Promise<KeykeeperKeyChangeRecoveryData> {
    const code = await this.newCode(user, newUserKey);
    // Fetched after the sheet, which can take minutes: the challenge lasts 5.
    const signing = await this.newSigningKey(user, newUserKey);
    return { ...code, ...signing };
  }

  private async newCode(
    user: Account,
    newUserKey: UserKey,
  ): Promise<Pick<KeykeeperKeyChangeRecoveryData, "recoveryCodeProofHash" | "recoveryCodeWrap">> {
    const profile: unknown = await this.apiService.send(
      "GET",
      "/accounts/profile",
      null,
      true,
      true,
    );
    if (!keyChangeAsksForCode(profile)) {
      return {};
    }
    const { sendsEmail } = await fetchKeykeeperSecondStepConfig(this.apiService);
    const made = await KeykeeperKeyChangeCodeDialogComponent.open(this.dialogService, {
      email: user.email,
      userKey: newUserKey,
      sendsEmail,
    });
    if (made == null) {
      throw new KeykeeperKeyChangeStoppedError(
        this.i18nService.t("keykeeperKeyChangeCodeNotSaved"),
      );
    }
    // The sheet wraps the key it was given; anything else would lock the code out.
    if (!sameKey(made.userKey, newUserKey)) {
      throw new Error("The new recovery code doesn't wrap the new encryption key.");
    }
    return { recoveryCodeProofHash: made.proofHash, recoveryCodeWrap: made.wrap };
  }

  private async newSigningKey(
    user: Account,
    newUserKey: UserKey,
  ): Promise<Pick<KeykeeperKeyChangeRecoveryData, "signingKey" | "challenge" | "signature">> {
    const { privateKey, publicKey } = await userKeySigningKey(newUserKey.toEncoded(), user.id);
    try {
      const answer: unknown = await this.apiService.send(
        "POST",
        "/keykeeper/user-key-signing-key/challenge",
        null,
        true,
        true,
      );
      const challenge =
        answer != null && typeof answer === "object"
          ? (answer as { challenge?: unknown }).challenge
          : null;
      const challengeBytes = typeof challenge === "string" ? challengeFrom(challenge) : null;
      if (typeof challenge !== "string" || challengeBytes == null) {
        throw new Error(this.i18nService.t("keykeeperKeyChangeNoChallenge"));
      }
      const signature = await signUserKeyProof(
        privateKey,
        "register",
        user.id,
        challengeBytes,
        await registerHash(publicKey),
      );
      return { signingKey: Utils.fromBufferToB64(publicKey), challenge, signature };
    } finally {
      privateKey.fill(0);
    }
  }
}

/** A challenge's 32 bytes, from its standard base64, or null for anything else. */
function challengeFrom(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    return null;
  }
  try {
    const bytes = Utils.fromB64ToArray(text);
    return bytes.length === CHALLENGE_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

function sameKey(a: UserKey, b: UserKey): boolean {
  const x = a.toEncoded();
  const y = b.toEncoded();
  return x.length === y.length && x.every((byte, i) => byte === y[i]);
}
