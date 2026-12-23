import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

import {
  extractWebAuthnRequestOptions,
  serializeWebAuthnAssertion,
  serverRefusalMessage,
  toPublicKeyRequestOptions,
} from "./webauthn-assertion";

describe("webauthn-assertion helpers", () => {
  describe("serverRefusalMessage", () => {
    it("prefers message, then error_description, then ErrorModel.Message", () => {
      expect(
        serverRefusalMessage(
          new ErrorResponse(
            {
              message: "Your session has ended, so nothing was saved. Sign in again.",
              error: "",
              error_description: "",
            },
            401,
          ),
        ),
      ).toBe("Your session has ended, so nothing was saved. Sign in again.");

      expect(
        serverRefusalMessage(
          new ErrorResponse(
            {
              error: "invalid_grant",
              error_description: "Two factor required.",
              ErrorModel: { Message: "Fallback message" },
            },
            400,
          ),
        ),
      ).toBe("Two factor required.");

      expect(
        serverRefusalMessage({
          error: "invalid_grant",
          error_description: "",
          ErrorModel: { Message: "Stage refusal" },
        }),
      ).toBe("Stage refusal");
    });

    it("returns null when no text is present", () => {
      expect(serverRefusalMessage(null)).toBeNull();
      expect(serverRefusalMessage({})).toBeNull();
    });
  });

  describe("extractWebAuthnRequestOptions", () => {
    it("reads object or JSON-encoded options from TwoFactorProviders2['7']", () => {
      const fromObject = new ErrorResponse(
        {
          message: "Two factor required.",
          TwoFactorProviders: ["7"],
          TwoFactorProviders2: {
            "7": { challenge: "Y2hhbGxlbmdl" },
          },
        },
        400,
      );
      expect(extractWebAuthnRequestOptions(fromObject)).toEqual({ challenge: "Y2hhbGxlbmdl" });

      const fromJson = new ErrorResponse(
        {
          message: "Two factor required.",
          TwoFactorProviders2: {
            "7": JSON.stringify({ challenge: "anNvbg" }),
          },
        },
        400,
      );
      expect(extractWebAuthnRequestOptions(fromJson)).toEqual({ challenge: "anNvbg" });
    });

    it("returns null for plain refusals without provider 7 options", () => {
      const refusal = new ErrorResponse(
        { message: "Add a passkey or security key first, in Settings, Two-step login." },
        400,
      );
      expect(extractWebAuthnRequestOptions(refusal)).toBeNull();
    });
  });

  describe("toPublicKeyRequestOptions and serializeWebAuthnAssertion", () => {
    it("converts base64url challenge and allowCredentials ids to binary buffers", () => {
      const options = toPublicKeyRequestOptions({
        challenge: "Y2hhbGxlbmdl",
        allowCredentials: [{ id: "Y3JlZC0x", type: "public-key" }],
      });
      expect(options.challenge).toBeInstanceOf(Uint8Array);
      expect(options.allowCredentials?.[0]?.id).toBeInstanceOf(Uint8Array);
    });

    it("serializes a PublicKeyCredential assertion to JSON", () => {
      const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
      const credential = {
        id: "cred-1",
        rawId: bytes,
        type: "public-key",
        getClientExtensionResults: () => ({}),
        response: {
          authenticatorData: bytes,
          clientDataJSON: bytes,
          signature: bytes,
        },
      } as unknown as PublicKeyCredential;

      const parsed = JSON.parse(serializeWebAuthnAssertion(credential));
      expect(parsed).toEqual({
        id: "cred-1",
        rawId: expect.any(String),
        type: "public-key",
        extensions: {},
        response: {
          authenticatorData: expect.any(String),
          clientDataJson: expect.any(String),
          signature: expect.any(String),
        },
      });
    });
  });
});
