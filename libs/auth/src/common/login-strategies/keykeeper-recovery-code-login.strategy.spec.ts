// Keykeeper: the recovery code's grant (DESIGN.md, "The recovery code
// (D47.1)", "Using it"): each answer is a step of the request, carried on the
// AuthResult, never a sign-in; a refusal is thrown with the server's sentence.

import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";
import { TwoFactorProviderType } from "@bitwarden/common/auth/enums/two-factor-provider-type";
import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { KeykeeperRecoveryCodeTokenRequest } from "@bitwarden/common/auth/models/request/identity-token/keykeeper-recovery-code-token.request";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { IdentityTwoFactorResponse } from "@bitwarden/common/auth/models/response/identity-two-factor.response";
import { TwoFactorService } from "@bitwarden/common/auth/two-factor";
import { BillingAccountProfileStateService } from "@bitwarden/common/billing/abstractions/account/billing-account-profile-state.service";
import { ClientType, DeviceType } from "@bitwarden/common/enums";
import { AccountCryptographicStateService } from "@bitwarden/common/key-management/account-cryptography/account-cryptographic-state.service";
import { FakeMasterPasswordService } from "@bitwarden/common/key-management/master-password/services/fake-master-password.service";
import { VaultTimeoutSettingsService } from "@bitwarden/common/key-management/vault-timeout";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { KdfConfigService, KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService } from "@bitwarden/legacy-crypto";

import { InternalUserDecryptionOptionsServiceAbstraction } from "../abstractions/user-decryption-options.service.abstraction";
import { KeykeeperRecoveryCodeLoginCredentials } from "../models/domain/keykeeper-recovery-code-login-credentials";
import { CACHE_KEY } from "../services/login-strategies/login-strategy.state";

import {
  KeykeeperRecoveryCodeLoginStrategy,
  KeykeeperRecoveryCodeLoginStrategyData,
} from "./keykeeper-recovery-code-login.strategy";
import { identityTokenResponseFactory } from "./login.strategy.spec-util";

const EMAIL = "ana@example.test";
const PROOF = "q1Wn0yX4fE7bD3kLm9pR2tV6zA8cH5jN0sU3wY7bQ1o=";
const ID = "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
const TOKEN = "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
const DEVICE_ID = "c0ffee00-1234-4abc-9def-001122334455";

/** The second-step stage, as a password sign-in's "two factor required" with KeykeeperRecovery. */
function secondStepStage(lostSecondStep: boolean) {
  return new IdentityTwoFactorResponse({
    message: "Two factor required.",
    error: "invalid_grant",
    error_description: "Two factor required.",
    TwoFactorProviders: ["0", "7"],
    TwoFactorProviders2: { "0": null, "7": { challenge: "abc" } },
    MasterPasswordPolicy: null,
    KeykeeperRecovery: { stage: "second-step", lostSecondStep },
  });
}

function emailStage(kind = "code") {
  return new ErrorResponse(
    {
      error: "invalid_grant",
      error_description: "Enter the code we sent to your email.",
      ErrorModel: { Message: "Enter the code we sent to your email.", Object: "error" },
      KeykeeperRecovery: {
        id: ID,
        token: TOKEN,
        kind,
        stage: "email",
        emailTo: "an**@example.test",
        expiresAt: "2026-12-22T10:51:00.000000Z",
      },
    },
    400,
    true,
  );
}

function waitingStage(endsTwoStep = false) {
  return new ErrorResponse(
    {
      error: "invalid_grant",
      error_description: "Your request is waiting. Come back to this device when its wait ends.",
      ErrorModel: {
        Message: "Your request is waiting. Come back to this device when its wait ends.",
        Object: "error",
      },
      KeykeeperRecovery: {
        id: ID,
        kind: "code",
        stage: "waiting",
        startedAt: "2026-12-22T10:42:00.000000Z",
        endsAt: "2026-12-25T10:42:00.000000Z",
        endsTwoStep,
      },
    },
    400,
    true,
  );
}

function refusal(message: string, status = 400) {
  return new ErrorResponse(
    {
      message,
      validationErrors: { "": [message] },
      errorModel: { message, object: "error" },
      error: "",
      error_description: "",
      object: "error",
    },
    status,
    true,
  );
}

describe("KeykeeperRecoveryCodeLoginStrategy", () => {
  let apiService: MockProxy<ApiService>;
  let tokenService: MockProxy<TokenService>;
  let twoFactorService: MockProxy<TwoFactorService>;
  let messagingService: MockProxy<MessagingService>;
  let strategy: KeykeeperRecoveryCodeLoginStrategy;

  /** The form the last token request sent. */
  const sent = () =>
    (
      apiService.postIdentityToken.mock.lastCall![0] as KeykeeperRecoveryCodeTokenRequest
    ).toIdentityToken(ClientType.Web);

  beforeEach(() => {
    apiService = mock<ApiService>();
    tokenService = mock<TokenService>();
    twoFactorService = mock<TwoFactorService>();
    messagingService = mock<MessagingService>();
    const appIdService = mock<AppIdService>();
    appIdService.getAppId.mockResolvedValue(DEVICE_ID);
    const platformUtilsService = mock<PlatformUtilsService>();
    platformUtilsService.getDevice.mockReturnValue(DeviceType.FirefoxBrowser);
    platformUtilsService.getDeviceString.mockReturnValue("firefox");

    strategy = new KeykeeperRecoveryCodeLoginStrategy(
      undefined,
      mockAccountServiceWith("user-1" as UserId),
      new FakeMasterPasswordService(),
      mock<KeyService>(),
      mock<EncryptService>(),
      apiService,
      tokenService,
      appIdService,
      platformUtilsService,
      messagingService,
      mock<LogService>(),
      twoFactorService,
      mock<InternalUserDecryptionOptionsServiceAbstraction>(),
      mock<BillingAccountProfileStateService>(),
      mock<VaultTimeoutSettingsService>(),
      mock<KdfConfigService>(),
      mock<EnvironmentService>(),
      mock<ConfigService>(),
      mock<AccountCryptographicStateService>(),
    );
  });

  it("is the recovery code's kind of sign-in", () => {
    expect(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF).type).toBe(
      AuthenticationType.KeykeeperRecoveryCode,
    );
  });

  it("sends the email, the proof, and this device as the first step", async () => {
    apiService.postIdentityToken.mockRejectedValue(emailStage());

    await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    expect(sent()).toEqual({
      grant_type: "keykeeper_recovery_code",
      deviceType: DeviceType.FirefoxBrowser,
      deviceIdentifier: DEVICE_ID,
      deviceName: "firefox",
      username: EMAIL,
      keykeeperRecoveryProof: PROOF,
    });
  });

  it("turns the second-step stage into upstream's two-step screen with providers 0 and 7", async () => {
    apiService.postIdentityToken.mockResolvedValue(secondStepStage(true));

    const result = await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    expect(result.requiresTwoFactor).toBe(true);
    expect(Object.keys(result.twoFactorProviders ?? {})).toEqual(["0", "7"]);
    expect(result.keykeeperRecovery).toEqual({ stage: "second-step", lostSecondStep: true });
    expect(twoFactorService.setProviders).toHaveBeenCalled();
    expect(messagingService.send).not.toHaveBeenCalledWith("loggedIn");
  });

  it("says when the lost second step may not be offered", async () => {
    apiService.postIdentityToken.mockResolvedValue(secondStepStage(false));

    const result = await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    expect(result.keykeeperRecovery).toEqual({ stage: "second-step", lostSecondStep: false });
  });

  it("sends the first step again with the second step, and goes on to the email stage", async () => {
    apiService.postIdentityToken.mockResolvedValueOnce(secondStepStage(true));
    await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
    const result = await strategy.logInTwoFactor(
      new TokenTwoFactorRequest(TwoFactorProviderType.Authenticator, "123456", false),
    );

    expect(sent()).toEqual(
      expect.objectContaining({
        username: EMAIL,
        keykeeperRecoveryProof: PROOF,
        twoFactorProvider: TwoFactorProviderType.Authenticator,
        twoFactorToken: "123456",
      }),
    );
    expect(result.requiresTwoFactor).toBe(false);
    expect(result.keykeeperRecovery).toEqual({
      stage: "email",
      id: ID,
      token: TOKEN,
      kind: "code",
      emailTo: "an**@example.test",
      expiresAt: "2026-12-22T10:51:00.000000Z",
    });
  });

  it('sends "I lost my second step too" without the second step', async () => {
    apiService.postIdentityToken.mockResolvedValueOnce(secondStepStage(true));
    await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
    const result = await strategy.logInKeykeeperRecovery({ lostSecondStep: true });

    expect(sent()).toEqual({
      grant_type: "keykeeper_recovery_code",
      deviceType: DeviceType.FirefoxBrowser,
      deviceIdentifier: DEVICE_ID,
      deviceName: "firefox",
      username: EMAIL,
      keykeeperRecoveryProof: PROOF,
      keykeeperLostSecondStep: "start",
    });
    expect(result.keykeeperRecovery?.stage).toBe("email");
  });

  it("sends the email code with the request's id and token, then gives the wait", async () => {
    apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
    await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    apiService.postIdentityToken.mockRejectedValueOnce(waitingStage(true));
    const result = await strategy.logInKeykeeperRecovery({ emailCode: " 12345678 " });

    expect(sent()).toEqual({
      grant_type: "keykeeper_recovery_code",
      deviceType: DeviceType.FirefoxBrowser,
      deviceIdentifier: DEVICE_ID,
      deviceName: "firefox",
      keykeeperRecoveryProof: PROOF,
      keykeeperRecoveryId: ID,
      keykeeperRecoveryToken: TOKEN,
      keykeeperRecoveryEmailCode: "12345678",
    });
    expect(result.keykeeperRecovery).toEqual({
      stage: "waiting",
      id: ID,
      token: null,
      kind: "code",
      startedAt: "2026-12-22T10:42:00.000000Z",
      endsAt: "2026-12-25T10:42:00.000000Z",
      endsTwoStep: true,
    });
  });

  it("asks for another code with no code", async () => {
    apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
    await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
    await strategy.logInKeykeeperRecovery({ emailCode: "" });

    expect(sent()).not.toHaveProperty("keykeeperRecoveryEmailCode");
    expect(sent()).toHaveProperty("keykeeperRecoveryId", ID);
  });

  it("comes back to a request with its id, its token, and the proof", async () => {
    apiService.postIdentityToken.mockRejectedValueOnce(waitingStage());

    const result = await strategy.logIn(
      new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF, { id: ID, token: TOKEN }),
    );

    expect(sent()).toEqual({
      grant_type: "keykeeper_recovery_code",
      deviceType: DeviceType.FirefoxBrowser,
      deviceIdentifier: DEVICE_ID,
      deviceName: "firefox",
      keykeeperRecoveryProof: PROOF,
      keykeeperRecoveryId: ID,
      keykeeperRecoveryToken: TOKEN,
    });
    expect(result.keykeeperRecovery?.stage).toBe("waiting");
  });

  it.each([
    ["a wrong code", "That recovery code isn't right.", 400],
    [
      "an account with no signing key",
      "This account can't be recovered with its code yet. It needs one unlock with its master password in an up-to-date PassBundle app first.",
      400,
    ],
    ["too many wrong second steps", "Too many wrong second steps. Try again tomorrow.", 429],
    ["too many tries", "Too many tries for this account. Wait a minute and try again.", 429],
  ])("throws %s with the server's sentence", async (_, sentence, status) => {
    const error = refusal(sentence, status);
    apiService.postIdentityToken.mockRejectedValue(error);

    const thrown = await strategy
      .logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF))
      .catch((e: unknown) => e);

    expect(thrown).toBe(error);
    expect(keykeeperRecoveryErrorText(thrown)).toBe(sentence);
  });

  it("never signs in, even if the server answers 200", async () => {
    apiService.postIdentityToken.mockResolvedValue(identityTokenResponseFactory());

    await expect(
      strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF)),
    ).rejects.toThrow();
    expect(tokenService.setTokens).not.toHaveBeenCalled();
    expect(messagingService.send).not.toHaveBeenCalledWith("loggedIn");
  });

  it("keeps its data through the login cache, the proof in memory state only", async () => {
    apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
    await strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF));

    const cache = strategy.exportCache();
    const restored = CACHE_KEY.deserializer(JSON.parse(JSON.stringify(cache)));

    expect(CACHE_KEY.stateDefinition.defaultStorageLocation).toBe("memory");
    expect(restored?.keykeeperRecoveryCode).toBeInstanceOf(KeykeeperRecoveryCodeLoginStrategyData);
    expect(restored?.keykeeperRecoveryCode?.userEnteredEmail).toBe(EMAIL);
    expect(restored?.keykeeperRecoveryCode?.tokenRequest.toIdentityToken(ClientType.Web)).toEqual(
      cache.keykeeperRecoveryCode?.tokenRequest.toIdentityToken(ClientType.Web),
    );
    expect(
      restored?.keykeeperRecoveryCode?.tokenRequest.toIdentityToken(ClientType.Web),
    ).toMatchObject({ keykeeperRecoveryId: ID, keykeeperRecoveryToken: TOKEN });
  });
});
