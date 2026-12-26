// Keykeeper: after the wait, on the device that asked (DESIGN.md, "The
// recovery code (D47.1)", "Using it", steps 6 to 8, "The recovery session",
// and "Finishing"). The words are typed again and sent as the proof with the
// request's id and token; the release's wrap is opened with the wrap key from
// those words, and the user key it holds must open the account's private key
// (and its hybrid private form, where it has one) before anything is kept.
// Then a new master password and a new recovery code for that same user key,
// signed over the latest recovery session's challenge with the user key's
// signing key, and the device is signed in.
//
// What it keeps is in this object only, never in storage, and only while the
// finishing pages are open: the user key, the wrap (which the server never
// sends again), the request's id and token, the proof (to ask for a fresh
// session), the latest session and its challenge, the account's id, and its
// KDF settings. `clear` drops it once finishing is over, and the page drops
// it when it's left. The release's wrap, the account's id, its private keys
// under the user key, and its KDF settings are also kept with the request in
// storage, which only the words open, until the request's end
// (KeykeeperRecoveryService.keepRelease), so a closed page can still finish.

import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperRecoveryCodeLoginCredentials,
  LoginStrategyServiceAbstraction,
} from "@bitwarden/auth/common";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import {
  KeykeeperRecoveryFinishValues,
  KeykeeperRecoveryKdf,
  KeykeeperRecoverySession,
} from "@bitwarden/common/auth/keykeeper/recovery-release";
import { KeykeeperRecoveryWaitingStage } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { UserKey } from "@bitwarden/common/types/key";
import {
  HybridKeyPair,
  kdfSettingsText,
  newMasterPasswordValuesHash,
  openRecoveryWrap,
  recoveryCodeSecrets,
  signUserKeyProof,
  userKeySigningKey,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  CryptoFunctionService,
  EncryptService,
  EncString,
  KdfConfig,
  KdfType,
  keykeeperCheckServerKdf,
  keykeeperUnknownKdfType,
  PBKDF2KdfConfig,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { PasswordInputResult } from "../input-password/password-input-result";
import { KeykeeperNewRecoveryCode } from "../registration/keykeeper-recovery-steps/keykeeper-recovery-steps.service";

import { KeykeeperRecoveryService } from "./keykeeper-recovery.service";

/**
 * The user key from the words didn't open the vault: the wrap, the account's
 * private key, or its hybrid private form refused it. Nothing was kept.
 * "Your recovery code didn't open your vault."
 */
export class KeykeeperRecoveryNotOpenedError extends Error {
  constructor() {
    super("Your recovery code didn't open your vault.");
    this.name = "KeykeeperRecoveryNotOpenedError";
  }
}

/**
 * The request was released before, and this page no longer has its wrap
 * (it's never sent again), so it can't open the vault with a fresh session.
 */
export class KeykeeperRecoveryWrapGoneError extends Error {
  constructor() {
    super("This page no longer has what opens your vault.");
    this.name = "KeykeeperRecoveryWrapGoneError";
  }
}

/** The request being finished, as this device came back to it. */
export type KeykeeperRecoveryComingBack = {
  email: string;
  id: string;
  token: string;
};

/** What the words after the wait came to: the wait again, or the vault opened. */
export type KeykeeperRecoveryComeBackOutcome =
  { waiting: KeykeeperRecoveryWaitingStage } | { opened: true };

/** What's kept, in memory only, from the vault's opening to the end of finishing. */
type Opened = {
  email: string;
  requestId: string;
  requestToken: string;
  proof: string;
  wrap: string;
  userKey: UserKey;
  userId: string;
  kdf: KeykeeperRecoveryKdf;
  session: KeykeeperRecoverySession;
  /** The organizations' master password policy, from the latest answer. */
  policy: MasterPasswordPolicyOptions | null;
};

/** The account's KDF settings as upstream's KdfConfig. */
export function keykeeperRecoveryKdfConfig(kdf: KeykeeperRecoveryKdf): KdfConfig {
  let config: KdfConfig;
  switch (kdf.kdfType) {
    case KdfType.Argon2id:
      config = new Argon2KdfConfig(kdf.iterations, kdf.memory ?? 0, kdf.parallelism ?? 0);
      break;
    case KdfType.PBKDF2_SHA256:
      config = new PBKDF2KdfConfig(kdf.iterations);
      break;
    default:
      // No other type is taken, as the core takes none.
      throw keykeeperUnknownKdfType();
  }
  // The release's KDF settings come from the server: a new master password is
  // never made with weaker ones than an account can have.
  keykeeperCheckServerKdf(config);
  return config;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/** A type 2 string (AES-256-CBC with HMAC-SHA256): `2.<iv>|<data>|<mac>`, each base64. */
const TYPE_TWO = /^2\.[A-Za-z0-9+/]+={0,2}\|[A-Za-z0-9+/]+={0,2}\|[A-Za-z0-9+/]+={0,2}$/;

/** The string as an EncString when it's a whole type 2 string, or null. */
function typeTwo(value: string): EncString | null {
  return TYPE_TWO.test(value) ? new EncString(value) : null;
}

@Injectable({ providedIn: "root" })
export class KeykeeperRecoveryFinishService {
  private readonly loginStrategyService = inject(LoginStrategyServiceAbstraction);
  private readonly masterPasswordService = inject(MasterPasswordServiceAbstraction);
  private readonly encryptService = inject(EncryptService);
  private readonly cryptoFunctionService = inject(CryptoFunctionService);
  private readonly recovery = inject(KeykeeperRecoveryService);

  private opened: Opened | null = null;

  /** The user key the words opened, for the new code's sheet. */
  userKey(): UserKey | null {
    return this.opened?.userKey ?? null;
  }

  /** The account's KDF settings, which the new master password keeps. */
  kdfConfig(): KdfConfig | null {
    return this.opened == null ? null : keykeeperRecoveryKdfConfig(this.opened.kdf);
  }

  /** The email of the account being finished. */
  email(): string | null {
    return this.opened?.email ?? null;
  }

  /**
   * What the person's organizations ask of the new master password, on top
   * of the master password rules, as the release or the latest fresh session
   * carried it; null when they ask nothing.
   */
  masterPasswordPolicy(): MasterPasswordPolicyOptions | null {
    return this.opened?.policy ?? null;
  }

  /**
   * Coming back after the wait (steps 6 and 7) with the words as
   * `readRecoveryCode` read them: the grant with the request's id and token
   * and the proof again. The wait again comes back as it is. A release is
   * opened here: KeykeeperRecoveryNotOpenedError when it doesn't open, with
   * nothing kept. A fresh session (the request was released before) goes on
   * with the wrap this page kept, which the words must open too;
   * KeykeeperRecoveryWrapGoneError when it has none. The server's refusals
   * are thrown as they came.
   */
  async comeBack(
    request: KeykeeperRecoveryComingBack,
    canonical: string,
  ): Promise<KeykeeperRecoveryComeBackOutcome> {
    const secrets = await recoveryCodeSecrets(canonical);
    const proof = Utils.fromBufferToB64(secrets.proof);
    const result = await this.loginStrategyService.logIn(
      new KeykeeperRecoveryCodeLoginCredentials(request.email, proof, {
        id: request.id,
        token: request.token,
      }),
    );
    if (result.keykeeperRecovery?.stage === "waiting") {
      return { waiting: result.keykeeperRecovery };
    }
    const release = result.keykeeperRecoveryRelease;
    if (release == null) {
      throw new Error("The server's answer couldn't be read. Try again.");
    }

    if (release.kind === "code") {
      this.clear();
      const userKey = await this.openVault(
        release.wrap,
        secrets.wrapKey,
        release.privateKey,
        release.kemPrivateKey,
      );
      this.opened = {
        email: request.email,
        requestId: request.id,
        requestToken: request.token,
        proof,
        wrap: release.wrap,
        userKey,
        userId: release.userId,
        kdf: release.kdf,
        session: release.session,
        policy: release.masterPasswordPolicy,
      };
      // The wrap is never sent again: kept with the request until its end, 7
      // days after this release, so a page closed before finishing can still
      // finish with a fresh session.
      await this.recovery.keepRelease(request.email, {
        wrap: release.wrap,
        userId: release.userId,
        privateKey: release.privateKey,
        kemPrivateKey: release.kemPrivateKey,
        kdf: release.kdf,
      });
      return { opened: true };
    }

    // A fresh session carries no wrap: the one this page has open, or the one
    // kept with the request since its release, opens the vault.
    if (this.opened == null || this.opened.requestId !== request.id) {
      const keptRequest = await firstValueFrom(this.recovery.kept$(request.email));
      const released = keptRequest?.id === request.id ? keptRequest.released : undefined;
      if (released == null) {
        throw new KeykeeperRecoveryWrapGoneError();
      }
      const userKey = await this.openVault(
        released.wrap,
        secrets.wrapKey,
        released.privateKey,
        released.kemPrivateKey,
      );
      this.opened = {
        email: request.email,
        requestId: request.id,
        requestToken: request.token,
        proof,
        wrap: released.wrap,
        userKey,
        userId: released.userId,
        kdf: released.kdf,
        session: release.session,
        policy: release.masterPasswordPolicy,
      };
      return { opened: true };
    }
    const kept = this.opened;
    const opening = await openRecoveryWrap(kept.wrap, secrets.wrapKey);
    if (!("userKey" in opening) || !sameBytes(opening.userKey, kept.userKey.toEncoded())) {
      throw new KeykeeperRecoveryNotOpenedError();
    }
    kept.proof = proof;
    kept.session = release.session;
    kept.policy = release.masterPasswordPolicy;
    return { opened: true };
  }

  /**
   * Finishing (step 8): the new master password's hash and the user key
   * under the new master key, made as a master password change makes them
   * with the account's KDF settings and the email as salt; the new recovery
   * code, which must wrap the user key that was opened; and the "finish"
   * signature over the latest session's challenge and these values. The
   * result is a sign-in, or `keykeeperRecoverySaved`; refusals are thrown
   * with the server's sentence.
   */
  async finish(password: PasswordInputResult, code: KeykeeperNewRecoveryCode): Promise<AuthResult> {
    const opened = this.opened;
    if (opened == null) {
      throw new Error("There's no opened vault to finish.");
    }
    if (!sameBytes(code.userKey.toEncoded(), opened.userKey.toEncoded())) {
      throw new Error("The new recovery code isn't for the key that was opened.");
    }

    const kdfConfig = keykeeperRecoveryKdfConfig(opened.kdf);
    const salt = this.masterPasswordService.emailToSalt(opened.email);
    const authentication = await this.masterPasswordService.makeMasterPasswordAuthenticationData(
      password.newPassword,
      kdfConfig,
      salt,
    );
    const unlock = await this.masterPasswordService.makeMasterPasswordUnlockData(
      password.newPassword,
      kdfConfig,
      salt,
      opened.userKey,
    );
    const values: KeykeeperRecoveryFinishValues = {
      masterPasswordHash: authentication.masterPasswordAuthenticationHash,
      key: unlock.masterKeyWrappedUserKey,
      kdf: opened.kdf,
      recoveryCodeProofHash: code.proofHash,
      recoveryCodeWrap: code.wrap,
    };
    const valuesHash = await newMasterPasswordValuesHash({
      requestId: opened.requestId,
      masterPasswordHash: values.masterPasswordHash,
      key: values.key,
      kdf: kdfSettingsText(values.kdf),
      recoveryCodeProofHash: values.recoveryCodeProofHash,
      recoveryCodeWrap: values.recoveryCodeWrap,
    });
    const signingKey = await userKeySigningKey(opened.userKey.toEncoded(), opened.userId);
    try {
      return await this.loginStrategyService.logInKeykeeperRecoveryFinish({
        email: opened.email,
        masterPassword: password.newPassword,
        recovery: { id: opened.requestId, token: opened.requestToken },
        proof: opened.proof,
        session: opened.session,
        values,
        sign: (challenge) =>
          signUserKeyProof(
            signingKey.privateKey,
            "finish",
            opened.userId,
            Utils.fromB64ToArray(challenge),
            valuesHash,
          ),
        renewed: (session) => {
          opened.session = session;
        },
      });
    } finally {
      signingKey.privateKey.fill(0);
    }
  }

  /** Drops everything kept: finished, saved, ended, or started again. */
  clear(): void {
    this.opened = null;
  }

  /**
   * The wrap opened with the wrap key, then the user key it holds checked
   * against the account's private key (a type 2 string: its MAC, then that it
   * decrypts, then that it's a PKCS #8 RSA key) and, where there's one, its
   * hybrid private form, opened as the vault opens it. Any failure:
   * KeykeeperRecoveryNotOpenedError.
   */
  private async openVault(
    wrap: string,
    wrapKey: Uint8Array,
    privateKey: string,
    kemPrivateKey: string | null,
  ): Promise<UserKey> {
    const opening = await openRecoveryWrap(wrap, wrapKey);
    if (!("userKey" in opening)) {
      throw new KeykeeperRecoveryNotOpenedError();
    }
    const userKey = new SymmetricCryptoKey(opening.userKey) as UserKey;
    try {
      const encryptedPrivateKey = typeTwo(privateKey);
      if (encryptedPrivateKey == null) {
        throw new Error("The account's private key isn't a type 2 string.");
      }
      const pkcs8 = await this.encryptService.unwrapDecapsulationKey(encryptedPrivateKey, userKey);
      const publicKey = await this.cryptoFunctionService.rsaExtractPublicKey(pkcs8);
      if (publicKey == null || publicKey.length === 0) {
        throw new Error("The account's private key isn't an RSA key.");
      }
      if (kemPrivateKey != null) {
        const encryptedForm = typeTwo(kemPrivateKey);
        if (encryptedForm == null) {
          throw new Error("The account's hybrid private form isn't a type 2 string.");
        }
        const form = await this.encryptService.decryptBytes(encryptedForm, userKey);
        if (form == null) {
          throw new Error("The account's hybrid private form didn't open.");
        }
        await HybridKeyPair.fromPrivateForm(form);
      }
    } catch {
      throw new KeykeeperRecoveryNotOpenedError();
    }
    return userKey;
  }
}
