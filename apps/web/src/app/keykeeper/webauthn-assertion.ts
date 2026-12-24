// Keykeeper: shared WebAuthn assertion and server refusal helpers for
// two-factor WebAuthn verification on account recovery and Strict routes
// (DESIGN.md, "Two-step login at sign-up (D47.2)" and "Strict: no way back (D54)").

import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { Fido2Utils } from "@bitwarden/common/platform/services/fido2/fido2-utils";

/** Reads the refusal sentence from a server error body (`message || error_description`), falling back to `ErrorModel.Message`. */
export function serverRefusalMessage(e: unknown): string | null {
  const raw =
    e instanceof ErrorResponse
      ? ((e as unknown as { response?: Record<string, unknown> }).response ?? null)
      : typeof e === "object" && e != null
        ? (e as Record<string, unknown>)
        : null;
  if (raw != null) {
    const errorModel = (raw.ErrorModel ?? raw.errorModel) as Record<string, unknown> | undefined;
    for (const candidate of [
      raw.message,
      raw.Message,
      raw.error_description,
      errorModel?.Message,
      errorModel?.message,
    ]) {
      if (typeof candidate === "string" && candidate.trim() !== "") {
        return candidate;
      }
    }
  }
  if (e instanceof ErrorResponse) {
    const single = e.getSingleMessage();
    if (typeof single === "string" && single.trim() !== "") {
      return single;
    }
  }
  return null;
}

/** Extracts WebAuthn request options from a 400 "Two factor required" error body, if present. */
export function extractWebAuthnRequestOptions(e: unknown): Record<string, unknown> | null {
  const raw =
    e instanceof ErrorResponse
      ? ((e as unknown as { response?: Record<string, unknown> }).response ?? null)
      : typeof e === "object" && e != null
        ? (e as Record<string, unknown>)
        : null;
  if (raw == null) {
    return null;
  }
  const providers2 = (raw.TwoFactorProviders2 ?? raw.twoFactorProviders2) as
    Record<string, unknown> | undefined;
  if (providers2 == null || typeof providers2 !== "object") {
    return null;
  }
  const provider7 = providers2["7"];
  if (typeof provider7 === "string") {
    try {
      const parsed = JSON.parse(provider7) as unknown;
      return typeof parsed === "object" && parsed != null
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof provider7 === "object" && provider7 != null
    ? (provider7 as Record<string, unknown>)
    : null;
}

/** Turns server WebAuthn assertion options (base64url fields) into `PublicKeyCredentialRequestOptions`. */
export function toPublicKeyRequestOptions(
  raw: Record<string, unknown>,
): PublicKeyCredentialRequestOptions {
  const source =
    typeof raw.publicKey === "object" && raw.publicKey != null
      ? (raw.publicKey as Record<string, unknown>)
      : raw;
  const copy: Record<string, unknown> = { ...source };
  if (typeof source.challenge === "string") {
    copy.challenge = Fido2Utils.stringToArray(source.challenge);
  }
  if (Array.isArray(source.allowCredentials)) {
    copy.allowCredentials = source.allowCredentials.map((entry: unknown) => {
      if (typeof entry === "object" && entry != null) {
        const item = entry as Record<string, unknown>;
        return {
          ...item,
          id: typeof item.id === "string" ? Fido2Utils.stringToArray(item.id) : item.id,
        };
      }
      return entry;
    });
  }
  return copy as unknown as PublicKeyCredentialRequestOptions;
}

/** Serializes a WebAuthn assertion the same way upstream's WebAuthn sign-in does. */
export function serializeWebAuthnAssertion(credential: PublicKeyCredential): string {
  const response = credential.response as AuthenticatorAssertionResponse;
  return JSON.stringify({
    id: credential.id,
    rawId: Fido2Utils.arrayToString(Fido2Utils.bufferSourceToUint8Array(credential.rawId)),
    type: credential.type,
    extensions: credential.getClientExtensionResults(),
    response: {
      authenticatorData: Fido2Utils.arrayToString(
        Fido2Utils.bufferSourceToUint8Array(response.authenticatorData),
      ),
      clientDataJson: Fido2Utils.arrayToString(
        Fido2Utils.bufferSourceToUint8Array(response.clientDataJSON),
      ),
      signature: Fido2Utils.arrayToString(Fido2Utils.bufferSourceToUint8Array(response.signature)),
    },
  });
}
