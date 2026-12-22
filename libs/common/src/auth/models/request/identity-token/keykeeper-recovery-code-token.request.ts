// Keykeeper: the recovery code's grant on the token endpoint,
// `grant_type=keykeeper_recovery_code` (DESIGN.md, "The recovery code
// (D47.1)", "Using it"). The server answers each step of the request here, so
// upstream's two-step screen drives its second step as it does a password
// sign-in's. It sends exactly the fields the server reads, by step:
//
// - first step: the email (`username`) and the proof, with
//   `keykeeperLostSecondStep=start` for "I lost my second step too";
// - second-step retry: the first step's fields again, with
//   `twoFactorProvider` and `twoFactorToken`;
// - every step after the first answer: the request's id and token instead of
//   the email, the code from the email at the email stage, and the proof
//   whenever this device has it (needed at and after the wait).
//
// The device fields go as a password sign-in sends them, from the same
// DeviceRequest. Nothing else: no scope, no client id, no "remember me".

import { ClientType } from "../../../../enums";

import { DeviceRequest } from "./device.request";
import { TokenTwoFactorRequest } from "./token-two-factor.request";
import { TokenRequest } from "./token.request";

/**
 * A recovery's own fields on a token request: the recovery code's grant, or
 * a password sign-in's lost second step (DESIGN.md, "A lost second step
 * (D47.4)").
 */
export type KeykeeperRecoveryTokenFields = {
  /** "start": begin without the second step ("I lost my second step"). First step only. */
  keykeeperLostSecondStep?: "start";
  /** The request's id, from the server's first answer. */
  keykeeperRecoveryId?: string;
  /** This device's token for the request, from the server's first answer. */
  keykeeperRecoveryToken?: string;
  /** The 8-digit code from the email; blank or absent asks for another. */
  keykeeperRecoveryEmailCode?: string;
};

/** Adds a recovery's own fields to a token request's form, where set. */
export function addKeykeeperRecoveryFields(
  fields: KeykeeperRecoveryTokenFields,
  form: Record<string, unknown>,
): void {
  if (fields.keykeeperLostSecondStep === "start") {
    form.keykeeperLostSecondStep = "start";
  }
  if (fields.keykeeperRecoveryId) {
    form.keykeeperRecoveryId = fields.keykeeperRecoveryId;
    if (fields.keykeeperRecoveryToken) {
      form.keykeeperRecoveryToken = fields.keykeeperRecoveryToken;
    }
  }
  if (fields.keykeeperRecoveryEmailCode) {
    form.keykeeperRecoveryEmailCode = fields.keykeeperRecoveryEmailCode;
  }
}

export class KeykeeperRecoveryCodeTokenRequest
  extends TokenRequest
  implements KeykeeperRecoveryTokenFields
{
  keykeeperLostSecondStep?: "start";
  keykeeperRecoveryId?: string;
  keykeeperRecoveryToken?: string;
  keykeeperRecoveryEmailCode?: string;

  constructor(
    /** The email as typed; sent only until the server gives the request's id. */
    public email: string,
    /** The proof (`recoveryProof`), standard base64; kept in memory only. */
    public proof: string | undefined,
    twoFactor?: TokenTwoFactorRequest,
    device?: DeviceRequest,
  ) {
    super(twoFactor, device);
  }

  /** The form fields for this step; the client id isn't one of them. */
  toIdentityToken(_clientId?: ClientType | string): Record<string, unknown> {
    const form: Record<string, unknown> = { grant_type: "keykeeper_recovery_code" };

    if (this.device) {
      form.deviceType = this.device.type;
      form.deviceIdentifier = this.device.identifier;
      form.deviceName = this.device.name;
    }

    if (!this.keykeeperRecoveryId) {
      form.username = this.email;
    }
    if (this.proof) {
      form.keykeeperRecoveryProof = this.proof;
    }

    // Only an authenticator code (0) or a security key's assertion (7) count
    // here; the screen offers no other.
    if (this.twoFactor?.token && this.twoFactor.provider != null) {
      form.twoFactorProvider = this.twoFactor.provider;
      form.twoFactorToken = this.twoFactor.token;
    }

    addKeykeeperRecoveryFields(this, form);
    return form;
  }

  static fromJSON(json: any): KeykeeperRecoveryCodeTokenRequest {
    return Object.assign(Object.create(KeykeeperRecoveryCodeTokenRequest.prototype), json, {
      device: json.device ? DeviceRequest.fromJSON(json.device) : undefined,
      twoFactor: json.twoFactor
        ? Object.assign(new TokenTwoFactorRequest(), json.twoFactor)
        : undefined,
    });
  }
}
