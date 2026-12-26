/**
 * Node's fetch globals (Request, Response), which jsdom lacks: coming back
 * and finishing go out through ApiService.fetch.
 * @jest-environment ../../libs/shared/test.environment.ts
 */

// Keykeeper: the recovery code's grant (DESIGN.md, "The recovery code
// (D47.1)", "Using it"): each answer is a step of the request, carried on the
// AuthResult, never a sign-in; a refusal is thrown with the server's sentence.
// After the wait, the release is read as it comes and never taken for a
// sign-in, and finishing signs in as a password sign-in does ("Finishing").

import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";
import { TwoFactorProviderType } from "@bitwarden/common/auth/enums/two-factor-provider-type";
import { KeykeeperRecoveryFinishValues } from "@bitwarden/common/auth/keykeeper/recovery-release";
import { keykeeperRecoveryErrorText } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { KeykeeperRecoveryCodeTokenRequest } from "@bitwarden/common/auth/models/request/identity-token/keykeeper-recovery-code-token.request";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { IdentityTwoFactorResponse } from "@bitwarden/common/auth/models/response/identity-two-factor.response";
import { TwoFactorService } from "@bitwarden/common/auth/two-factor";
import { BillingAccountProfileStateService } from "@bitwarden/common/billing/abstractions/account/billing-account-profile-state.service";
import { ClientType, DeviceType } from "@bitwarden/common/enums";
import { AccountCryptographicStateService } from "@bitwarden/common/key-management/account-cryptography/account-cryptographic-state.service";
import { FakeMasterPasswordService } from "@bitwarden/common/key-management/master-password/services/fake-master-password.service";
import {
  VaultTimeoutAction,
  VaultTimeoutSettingsService,
} from "@bitwarden/common/key-management/vault-timeout";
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
import { UnlockService } from "@bitwarden/unlock";

import { InternalUserDecryptionOptionsServiceAbstraction } from "../abstractions/user-decryption-options.service.abstraction";
import { KeykeeperRecoveryCodeLoginCredentials } from "../models/domain/keykeeper-recovery-code-login-credentials";
import { CACHE_KEY } from "../services/login-strategies/login-strategy.state";

import {
  KeykeeperRecoveryCodeLoginStrategy,
  KeykeeperRecoveryCodeLoginStrategyData,
  KeykeeperRecoveryFinish,
} from "./keykeeper-recovery-code-login.strategy";
import { identityTokenResponseFactory } from "./login.strategy.spec-util";

const EMAIL = "ana@example.test";
const PROOF = "q1Wn0yX4fE7bD3kLm9pR2tV6zA8cH5jN0sU3wY7bQ1o=";
const ID = "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
const TOKEN = "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
const DEVICE_ID = "c0ffee00-1234-4abc-9def-001122334455";
const USER_ID = "3a5e0c2b-7d14-4f6a-9b8c-1d2e3f405162" as UserId;
const SESSION = "c2Vzc2lvbi10b2tlbi1mb3ItdGhlLXJlY292ZXJ5LTE";
const FRESH_SESSION = "YS1mcmVzaC1zZXNzaW9uLWZvci10aGUtcmVjb3Zlcnk";
const CHALLENGE = "Y2hhbGxlbmdlLWJ5dGVzLWZvci10aGUtcmVjb3Zlcnk=";
const FRESH_CHALLENGE = "ZnJlc2gtY2hhbGxlbmdlLWZvci10aGUtcmVjb3Zlcnk=";
const WRAP = "2.d3JhcC1pdg==|d3JhcC1kYXRh|d3JhcC1tYWM=";
const NEW_MASTER_PASSWORD = "seven owls hum softly at dawn";
const DEVICE_TOKEN = "ZGV2aWNlLXRva2VuLWZvci10aGlzLWRldmljZS0xMjM";
const RAN_OUT = "Your 15 minutes to finish ran out. Type your recovery code again to go on.";

/** A JSON answer, as the server sends one. */
function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** The first release after the wait. */
function releasedAnswer() {
  return json(200, {
    KeykeeperRecoverySession: SESSION,
    expires_in: 900,
    UserId: USER_ID,
    PrivateKey: "2.cHJpdg==|cHJpdg==|cHJpdg==",
    KeykeeperKemPrivateKey: null,
    Kdf: 0,
    KdfIterations: 600000,
    KdfMemory: null,
    KdfParallelism: null,
    KeykeeperRecovery: { kind: "code", wrap: WRAP, challenge: CHALLENGE },
    MasterPasswordPolicy: { Object: "masterPasswordPolicy" },
  });
}

/** A released request asked again: a fresh session only. */
function freshSessionAnswer() {
  return json(200, {
    KeykeeperRecoverySession: FRESH_SESSION,
    expires_in: 900,
    KeykeeperRecovery: { kind: "session", challenge: FRESH_CHALLENGE },
    MasterPasswordPolicy: { Object: "masterPasswordPolicy" },
  });
}

/** Finishing's 200: a password sign-in for this device. */
function signedInAnswer() {
  return json(200, {
    access_token: "ACCESS_TOKEN",
    expires_in: 3600,
    token_type: "Bearer",
    refresh_token: "REFRESH_TOKEN",
    Key: "2.a2V5|a2V5|a2V5",
    PrivateKey: "2.cHJpdg==|cHJpdg==|cHJpdg==",
    Kdf: 0,
    KdfIterations: 600000,
    KdfMemory: null,
    KdfParallelism: null,
    ForcePasswordReset: false,
    MasterPasswordPolicy: null,
    UserDecryptionOptions: {
      HasMasterPassword: true,
      MasterPasswordUnlock: {
        Salt: EMAIL,
        Kdf: { KdfType: 0, Iterations: 600000 },
        MasterKeyEncryptedUserKey: "2.a2V5|a2V5|a2V5",
      },
    },
    AccountKeys: {
      publicKeyEncryptionKeyPair: {
        wrappedPrivateKey: "2.cHJpdg==|cHJpdg==|cHJpdg==",
        publicKey: "PUBLIC_KEY",
      },
    },
    TwoFactorToken: DEVICE_TOKEN,
    KeykeeperRecovered: { device: "Web vault in Firefox" },
  });
}

/** A plain refusal's body. */
function refusalBody(message: string) {
  return {
    message,
    validationErrors: { "": [message] },
    errorModel: { message, object: "error" },
    error: "",
    error_description: "",
    object: "error",
  };
}

const VALUES: KeykeeperRecoveryFinishValues = {
  masterPasswordHash: "bmV3LW1hc3Rlci1wYXNzd29yZC1oYXNo",
  key: "2.a2V5|a2V5|a2V5",
  kdf: { kdfType: 0, iterations: 600000 },
  recoveryCodeProofHash: "eYfIy+ngHZY33LH+gx0TxYRwgYcCHlEP0jZUzQl3tJQ=",
  recoveryCodeWrap: "2.d3JhcA==|d3JhcA==|d3JhcA==",
};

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

function waitingBody(endsTwoStep = false) {
  return {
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
  };
}

function waitingStage(endsTwoStep = false) {
  return new ErrorResponse(waitingBody(endsTwoStep), 400, true);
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
  let unlockService: MockProxy<UnlockService>;
  let vaultTimeoutSettingsService: MockProxy<VaultTimeoutSettingsService>;
  let strategy: KeykeeperRecoveryCodeLoginStrategy;
  /** What went out through ApiService.fetch, and what each answers next. */
  let fetched: Request[];
  let identityAnswers: Response[];
  let finishAnswers: Response[];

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
    platformUtilsService.getClientType.mockReturnValue(ClientType.Web);
    unlockService = mock<UnlockService>();
    vaultTimeoutSettingsService = mock<VaultTimeoutSettingsService>();
    vaultTimeoutSettingsService.getVaultTimeoutActionByUserId$.mockReturnValue(
      of(VaultTimeoutAction.Lock),
    );
    vaultTimeoutSettingsService.getVaultTimeoutByUserId$.mockReturnValue(of(15));
    tokenService.decodeAccessToken.mockResolvedValue({ sub: USER_ID, email: EMAIL });

    // Plain objects, never a bare mock, where an observable emits them.
    const environmentService = mock<EnvironmentService>();
    (environmentService as { environment$: unknown }).environment$ = of({
      getIdentityUrl: () => "https://vault.example.test/identity",
      getApiUrl: () => "https://vault.example.test/api",
      hasBaseUrl: () => true,
    });
    fetched = [];
    identityAnswers = [];
    finishAnswers = [];
    apiService.fetch.mockImplementation(async (request: Request) => {
      fetched.push(request);
      const next = request.url.endsWith("/connect/token")
        ? identityAnswers.shift()
        : finishAnswers.shift();
      if (next == null) {
        throw new Error(`Nothing to answer ${request.url} with.`);
      }
      return next;
    });

    strategy = new KeykeeperRecoveryCodeLoginStrategy(
      undefined,
      unlockService,
      mockAccountServiceWith(USER_ID),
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
      vaultTimeoutSettingsService,
      mock<KdfConfigService>(),
      environmentService,
      mock<ConfigService>(),
      mock<AccountCryptographicStateService>(),
    );
  });

  /** The form a request through ApiService.fetch sent. */
  const formOf = async (request: Request) =>
    Object.fromEntries(new URLSearchParams(await request.text()));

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
    identityAnswers.push(json(400, waitingBody()));

    const result = await strategy.logIn(
      new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF, { id: ID, token: TOKEN }),
    );

    expect(apiService.postIdentityToken).not.toHaveBeenCalled();
    expect(fetched[0].url).toBe("https://vault.example.test/identity/connect/token");
    expect(await formOf(fetched[0])).toEqual({
      grant_type: "keykeeper_recovery_code",
      deviceType: String(DeviceType.FirefoxBrowser),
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

  // After the wait (DESIGN.md, "Using it", steps 6 to 8, "The recovery
  // session", and "Finishing").
  describe("after the wait", () => {
    const comingBack = () =>
      new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF, { id: ID, token: TOKEN });

    /** What finishing takes, with a stand-in signature that names its challenge. */
    function finishing(overrides: Partial<KeykeeperRecoveryFinish> = {}): KeykeeperRecoveryFinish {
      return {
        email: EMAIL,
        masterPassword: NEW_MASTER_PASSWORD,
        recovery: { id: ID, token: TOKEN },
        proof: PROOF,
        session: { token: SESSION, expiresIn: 900, challenge: CHALLENGE },
        values: VALUES,
        sign: jest.fn(async (challenge: string) => `signed:${challenge}`),
        renewed: jest.fn(),
        ...overrides,
      };
    }

    const finishRequests = () =>
      fetched.filter((r) => r.url.endsWith("/keykeeper/recovery/finish"));
    const grantRequests = () => fetched.filter((r) => r.url.endsWith("/connect/token"));

    it("reads the release as it comes, never as a sign-in", async () => {
      identityAnswers.push(releasedAnswer());

      const result = await strategy.logIn(comingBack());

      expect(apiService.postIdentityToken).not.toHaveBeenCalled();
      expect(result.keykeeperRecoveryRelease).toEqual({
        kind: "code",
        session: { token: SESSION, expiresIn: 900, challenge: CHALLENGE },
        masterPasswordPolicy: null,
        userId: USER_ID,
        privateKey: "2.cHJpdg==|cHJpdg==|cHJpdg==",
        kemPrivateKey: null,
        kdf: { kdfType: 0, iterations: 600000 },
        wrap: WRAP,
      });
      expect(result.userId).toBeUndefined();
      expect(result.requiresTwoFactor).toBe(false);
      expect(tokenService.setTokens).not.toHaveBeenCalled();
      expect(unlockService.unlockWithMasterPassword).not.toHaveBeenCalled();
      expect(messagingService.send).not.toHaveBeenCalledWith("loggedIn");
    });

    it("refuses a 200 it can't read as a release", async () => {
      identityAnswers.push(json(200, { access_token: "ACCESS_TOKEN", token_type: "Bearer" }));

      await expect(strategy.logIn(comingBack())).rejects.toThrow(
        "The server's answer couldn't be read. Try again.",
      );
      expect(tokenService.setTokens).not.toHaveBeenCalled();
    });

    it.each([
      ["canceled", "This was canceled from one of your devices or your email."],
      ["ended", "This request has ended. Start again."],
      ["a wrong code", "That recovery code isn't right."],
    ])("throws a coming back that was %s with the server's sentence", async (_, sentence) => {
      identityAnswers.push(json(400, refusalBody(sentence)));

      const thrown = await strategy.logIn(comingBack()).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(ErrorResponse);
      expect(keykeeperRecoveryErrorText(thrown)).toBe(sentence);
    });

    it("finishes with the recovery session as the bearer token and the values as sent", async () => {
      finishAnswers.push(signedInAnswer());
      const finish = finishing();

      await strategy.finishKeykeeperRecovery(finish);

      const [request] = finishRequests();
      expect(request.url).toBe("https://vault.example.test/api/keykeeper/recovery/finish");
      expect(request.headers.get("Authorization")).toBe(`Bearer ${SESSION}`);
      expect(JSON.parse(await request.text())).toEqual({
        masterPasswordHash: VALUES.masterPasswordHash,
        key: VALUES.key,
        kdf: { kdfType: 0, iterations: 600000 },
        recoveryCodeProofHash: VALUES.recoveryCodeProofHash,
        recoveryCodeWrap: VALUES.recoveryCodeWrap,
        signature: `signed:${CHALLENGE}`,
        clientId: "web",
      });
      expect(finish.sign).toHaveBeenCalledTimes(1);
      expect(grantRequests()).toHaveLength(0);
    });

    it("finishes the 200 as a password sign-in, unlocked with the new master password", async () => {
      finishAnswers.push(signedInAnswer());

      const result = await strategy.finishKeykeeperRecovery(finishing());

      expect(result.userId).toBe(USER_ID);
      expect(result.masterPassword).toBe(NEW_MASTER_PASSWORD);
      expect(result.keykeeperRecoverySaved).toBeUndefined();
      expect(tokenService.setTokens).toHaveBeenCalledWith(
        "ACCESS_TOKEN",
        VaultTimeoutAction.Lock,
        15,
        "REFRESH_TOKEN",
      );
      // This device's known-device token, kept as a remembered device's.
      expect(tokenService.setTwoFactorToken).toHaveBeenCalledWith(EMAIL, DEVICE_TOKEN);
      expect(unlockService.unlockWithMasterPassword).toHaveBeenCalledWith(
        USER_ID,
        NEW_MASTER_PASSWORD,
      );
      expect(messagingService.send).toHaveBeenCalledWith("loggedIn");
      // The new master password goes nowhere near the login cache.
      expect(JSON.stringify(strategy.exportCache())).not.toContain(NEW_MASTER_PASSWORD);
    });

    it("asks once for a fresh session when the session ran out, and finishes over its challenge", async () => {
      finishAnswers.push(json(401, refusalBody(RAN_OUT)), signedInAnswer());
      identityAnswers.push(freshSessionAnswer());
      const finish = finishing();

      const result = await strategy.finishKeykeeperRecovery(finish);

      expect(result.userId).toBe(USER_ID);
      expect(grantRequests()).toHaveLength(1);
      expect(await formOf(grantRequests()[0])).toEqual({
        grant_type: "keykeeper_recovery_code",
        deviceType: String(DeviceType.FirefoxBrowser),
        deviceIdentifier: DEVICE_ID,
        deviceName: "firefox",
        keykeeperRecoveryProof: PROOF,
        keykeeperRecoveryId: ID,
        keykeeperRecoveryToken: TOKEN,
      });
      const [first, second] = finishRequests();
      expect(first.headers.get("Authorization")).toBe(`Bearer ${SESSION}`);
      expect(second.headers.get("Authorization")).toBe(`Bearer ${FRESH_SESSION}`);
      expect(JSON.parse(await second.text()).signature).toBe(`signed:${FRESH_CHALLENGE}`);
      expect(finish.sign).toHaveBeenLastCalledWith(FRESH_CHALLENGE);
      expect(finish.renewed).toHaveBeenCalledWith({
        token: FRESH_SESSION,
        expiresIn: 900,
        challenge: FRESH_CHALLENGE,
      });
    });

    it("says the server's sentence when the fresh session runs out too, without asking again", async () => {
      finishAnswers.push(json(401, refusalBody(RAN_OUT)), json(401, refusalBody(RAN_OUT)));
      identityAnswers.push(freshSessionAnswer());

      const thrown = await strategy.finishKeykeeperRecovery(finishing()).catch((e: unknown) => e);

      expect(keykeeperRecoveryErrorText(thrown)).toBe(RAN_OUT);
      expect(grantRequests()).toHaveLength(1);
      expect(finishRequests()).toHaveLength(2);
      expect(tokenService.setTokens).not.toHaveBeenCalled();
    });

    it("says why when the fresh session is refused", async () => {
      finishAnswers.push(json(401, refusalBody(RAN_OUT)));
      identityAnswers.push(json(400, refusalBody("This request has ended. Start again.")));

      const thrown = await strategy.finishKeykeeperRecovery(finishing()).catch((e: unknown) => e);

      expect(keykeeperRecoveryErrorText(thrown)).toBe("This request has ended. Start again.");
      expect(finishRequests()).toHaveLength(1);
    });

    it.each([
      [
        "single sign-on",
        {
          error: "invalid_grant",
          error_description: "Your organization requires you to sign in with single sign-on.",
          SsoOrganizationIdentifier: "acme",
          ErrorModel: {
            Message: "Your organization requires you to sign in with single sign-on.",
            Object: "error",
          },
        },
        { singleSignOn: "Your organization requires you to sign in with single sign-on." },
      ],
      [
        "a two-step rule",
        {
          error: "invalid_grant",
          error_description: "Acme Dental requires two-step login.",
          KeykeeperTwoStepSetup: "setup-token",
          KeykeeperTwoStepRequiredBy: ["Acme Dental"],
          TwoFactorToken: "known-device-token",
          ErrorModel: { Message: "Acme Dental requires two-step login." },
        },
        { singleSignOn: null },
      ],
      [
        "the second step they turned on meanwhile",
        {
          error: "invalid_grant",
          error_description:
            "Your new master password is saved. Sign in with it and your second step.",
          KeykeeperAskSecondStep: true,
        },
        { singleSignOn: null },
      ],
    ])("tells a save that %s follows, without signing in", async (_, body, saved) => {
      finishAnswers.push(json(400, body));

      const result = await strategy.finishKeykeeperRecovery(finishing());

      expect(result.keykeeperRecoverySaved).toEqual(saved);
      expect(result.keykeeperTwoStepSetup).toBeUndefined();
      expect(tokenService.setTokens).not.toHaveBeenCalled();
      expect(unlockService.unlockWithMasterPassword).not.toHaveBeenCalled();
      // This device is known from now on, where the server says so.
      const known = "TwoFactorToken" in body ? [[expect.any(String), "known-device-token"]] : [];
      expect(tokenService.setTwoFactorToken.mock.calls).toEqual(known);
    });

    it.each([
      "This device couldn't show that it opened your account's key, so nothing was saved. Start again.",
      "That's the recovery code you just used. Make a new one.",
      "PBKDF2 needs at least 600,000 iterations.",
    ])("throws the refusal %s as the server says it", async (sentence) => {
      finishAnswers.push(json(400, refusalBody(sentence)));

      const thrown = await strategy.finishKeykeeperRecovery(finishing()).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(ErrorResponse);
      expect(keykeeperRecoveryErrorText(thrown)).toBe(sentence);
      expect(grantRequests()).toHaveLength(0);
    });

    it("never signs in from the grant itself, even after a finish", async () => {
      finishAnswers.push(json(400, refusalBody("This request has ended. Start again.")));
      await strategy.finishKeykeeperRecovery(finishing()).catch((): void => undefined);

      apiService.postIdentityToken.mockResolvedValue(identityTokenResponseFactory());
      await expect(
        strategy.logIn(new KeykeeperRecoveryCodeLoginCredentials(EMAIL, PROOF)),
      ).rejects.toThrow();
      expect(tokenService.setTokens).not.toHaveBeenCalled();
    });
  });
});
