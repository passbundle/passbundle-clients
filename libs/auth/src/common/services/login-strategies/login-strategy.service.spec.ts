import { MockProxy, mock } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom, of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";
import { TwoFactorProviderType } from "@bitwarden/common/auth/enums/two-factor-provider-type";
import { KEYKEEPER_PENDING_RECOVERED } from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { TokenTwoFactorRequest } from "@bitwarden/common/auth/models/request/identity-token/token-two-factor.request";
import { IdentityTokenResponse } from "@bitwarden/common/auth/models/response/identity-token.response";
import { IdentityTwoFactorResponse } from "@bitwarden/common/auth/models/response/identity-two-factor.response";
import { UserDecryptionOptionsResponse } from "@bitwarden/common/auth/models/response/user-decryption-options/user-decryption-options.response";
import {
  PasswordPreloginData,
  PasswordPreloginService,
} from "@bitwarden/common/auth/password-prelogin";
import { TwoFactorService } from "@bitwarden/common/auth/two-factor";
import { BillingAccountProfileStateService } from "@bitwarden/common/billing/abstractions/account/billing-account-profile-state.service";
import { DefaultAccountCryptographicStateService } from "@bitwarden/common/key-management/account-cryptography/default-account-cryptographic-state.service";
import { DeviceTrustServiceAbstraction } from "@bitwarden/common/key-management/device-trust/abstractions/device-trust.service.abstraction";
import { KeyConnectorService } from "@bitwarden/common/key-management/key-connector/abstractions/key-connector.service";
import { FakeMasterPasswordService } from "@bitwarden/common/key-management/master-password/services/fake-master-password.service";
import {
  VaultTimeoutAction,
  VaultTimeoutSettingsService,
} from "@bitwarden/common/key-management/vault-timeout";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { AppIdService } from "@bitwarden/common/platform/abstractions/app-id.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import {
  FakeAccountService,
  FakeGlobalStateProvider,
  mockAccountServiceWith,
} from "@bitwarden/common/spec";
import { PasswordStrengthServiceAbstraction } from "@bitwarden/common/tools/password-strength";
import { UserId } from "@bitwarden/common/types/guid";
import { KdfConfigService, KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  Argon2KdfConfig,
  EncryptService,
  KdfType,
  LegacyCompatKeyService,
  PBKDF2KdfConfig,
} from "@bitwarden/legacy-crypto";
import { UnlockService } from "@bitwarden/unlock";

import {
  AuthRequestServiceAbstraction,
  InternalUserDecryptionOptionsServiceAbstraction,
} from "../../abstractions";
import { LoginStrategyCacheService } from "../../abstractions/login-strategy-cache.service";
import { LoginStrategySessionTimeoutService } from "../../abstractions/login-strategy-session-timeout.service";
import { KeykeeperRecoveryCodeLoginStrategy } from "../../login-strategies/keykeeper-recovery-code-login.strategy";
import {
  AuthRequestLoginCredentials,
  KeykeeperRecoveryCodeLoginCredentials,
  PasswordLoginCredentials,
  SsoLoginCredentials,
} from "../../models";
import { UserDecryptionOptionsService } from "../user-decryption-options/user-decryption-options.service";

import { LoginStrategyService } from "./login-strategy.service";
import { CacheData } from "./login-strategy.state";

const argon2PreloginData = new PasswordPreloginData(new Argon2KdfConfig(2, 16, 1), "prelogin-salt");

describe("LoginStrategyService", () => {
  let sut: LoginStrategyService;

  let accountService: FakeAccountService;
  let masterPasswordService: FakeMasterPasswordService;
  let keyService: MockProxy<KeyService>;
  let legacyCompatKeyService: MockProxy<LegacyCompatKeyService>;
  let apiService: MockProxy<ApiService>;
  let tokenService: MockProxy<TokenService>;
  let appIdService: MockProxy<AppIdService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let messagingService: MockProxy<MessagingService>;
  let logService: MockProxy<LogService>;
  let keyConnectorService: MockProxy<KeyConnectorService>;
  let unlockService: MockProxy<UnlockService>;
  let environmentService: MockProxy<EnvironmentService>;
  let twoFactorService: MockProxy<TwoFactorService>;
  let i18nService: MockProxy<I18nService>;
  let encryptService: MockProxy<EncryptService>;
  let passwordStrengthService: MockProxy<PasswordStrengthServiceAbstraction>;
  let policyService: MockProxy<PolicyService>;
  let deviceTrustService: MockProxy<DeviceTrustServiceAbstraction>;
  let authRequestService: MockProxy<AuthRequestServiceAbstraction>;
  let userDecryptionOptionsService: MockProxy<InternalUserDecryptionOptionsServiceAbstraction>;
  let billingAccountProfileStateService: MockProxy<BillingAccountProfileStateService>;
  let vaultTimeoutSettingsService: MockProxy<VaultTimeoutSettingsService>;
  let kdfConfigService: MockProxy<KdfConfigService>;
  let configService: MockProxy<ConfigService>;
  let accountCryptographicStateService: MockProxy<DefaultAccountCryptographicStateService>;
  let passwordPreloginService: MockProxy<PasswordPreloginService>;
  let loginStrategyCacheService: MockProxy<LoginStrategyCacheService>;
  let loginStrategySessionTimeoutService: MockProxy<LoginStrategySessionTimeoutService>;

  let stateProvider: FakeGlobalStateProvider;

  const userId = "USER_ID" as UserId;

  beforeEach(() => {
    accountService = mockAccountServiceWith(userId);
    masterPasswordService = new FakeMasterPasswordService();
    unlockService = mock<UnlockService>();
    keyService = mock<KeyService>();
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    apiService = mock<ApiService>();
    tokenService = mock<TokenService>();
    appIdService = mock<AppIdService>();
    platformUtilsService = mock<PlatformUtilsService>();
    messagingService = mock<MessagingService>();
    logService = mock<LogService>();
    keyConnectorService = mock<KeyConnectorService>();
    unlockService = mock<UnlockService>();
    environmentService = mock<EnvironmentService>();
    twoFactorService = mock<TwoFactorService>();
    i18nService = mock<I18nService>();
    encryptService = mock<EncryptService>();
    passwordStrengthService = mock<PasswordStrengthServiceAbstraction>();
    policyService = mock<PolicyService>();
    deviceTrustService = mock<DeviceTrustServiceAbstraction>();
    authRequestService = mock<AuthRequestServiceAbstraction>();
    userDecryptionOptionsService = mock<UserDecryptionOptionsService>();
    billingAccountProfileStateService = mock<BillingAccountProfileStateService>();
    stateProvider = new FakeGlobalStateProvider();
    vaultTimeoutSettingsService = mock<VaultTimeoutSettingsService>();
    kdfConfigService = mock<KdfConfigService>();
    configService = mock<ConfigService>();
    accountCryptographicStateService = mock<DefaultAccountCryptographicStateService>();
    passwordPreloginService = mock<PasswordPreloginService>();
    loginStrategyCacheService = mock<LoginStrategyCacheService>();
    loginStrategySessionTimeoutService = mock<LoginStrategySessionTimeoutService>();

    const currentAuthTypeSubject = new BehaviorSubject<AuthenticationType | null>(null);
    const cacheDataSubject = new BehaviorSubject<CacheData | null>(null);
    const cacheExpirationSubject = new BehaviorSubject<Date | null>(null);

    loginStrategyCacheService.currentAuthType$ = currentAuthTypeSubject.asObservable();
    loginStrategyCacheService.cacheData$ = cacheDataSubject.asObservable();
    loginStrategyCacheService.cacheExpiration$ = cacheExpirationSubject.asObservable();

    loginStrategyCacheService.setCurrentAuthType.mockImplementation(async (type) => {
      currentAuthTypeSubject.next(type);
    });
    loginStrategyCacheService.setCacheData.mockImplementation(async (data) => {
      cacheDataSubject.next(data);
    });
    loginStrategyCacheService.setCacheExpiration.mockImplementation(async (date) => {
      cacheExpirationSubject.next(date);
    });
    loginStrategyCacheService.clearCache.mockImplementation(async () => {
      currentAuthTypeSubject.next(null);
      cacheDataSubject.next(null);
      cacheExpirationSubject.next(null);
    });

    passwordPreloginService.getPreloginData$.mockReturnValue(
      of(new PasswordPreloginData(PBKDF2KdfConfig.createDefault(), "prelogin-salt")),
    );
    legacyCompatKeyService.makeMasterKey.mockResolvedValue({} as any);

    sut = new LoginStrategyService(
      accountService,
      masterPasswordService,
      keyService,
      apiService,
      tokenService,
      appIdService,
      platformUtilsService,
      messagingService,
      logService,
      keyConnectorService,
      environmentService,
      twoFactorService,
      i18nService,
      encryptService,
      passwordStrengthService,
      policyService,
      deviceTrustService,
      authRequestService,
      userDecryptionOptionsService,
      stateProvider,
      billingAccountProfileStateService,
      vaultTimeoutSettingsService,
      kdfConfigService,
      configService,
      accountCryptographicStateService,
      passwordPreloginService,
      unlockService,
      loginStrategyCacheService,
      loginStrategySessionTimeoutService,
      legacyCompatKeyService,
    );

    const mockVaultTimeoutAction = VaultTimeoutAction.Lock;
    const mockVaultTimeoutActionBSub = new BehaviorSubject<VaultTimeoutAction>(
      mockVaultTimeoutAction,
    );
    vaultTimeoutSettingsService.getVaultTimeoutActionByUserId$.mockReturnValue(
      mockVaultTimeoutActionBSub.asObservable(),
    );

    const mockVaultTimeout = 1000;

    const mockVaultTimeoutBSub = new BehaviorSubject<number>(mockVaultTimeout);
    vaultTimeoutSettingsService.getVaultTimeoutByUserId$.mockReturnValue(
      mockVaultTimeoutBSub.asObservable(),
    );
  });

  it("should return an AuthResult on successful login", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    apiService.postIdentityToken.mockResolvedValue(
      new IdentityTokenResponse({
        ForcePasswordReset: false,
        Kdf: KdfType.Argon2id,
        KdfIterations: 2,
        KdfMemory: 16,
        KdfParallelism: 1,
        Key: "KEY",
        PrivateKey: "PRIVATE_KEY",
        AccountKeys: {
          publicKeyEncryptionKeyPair: {
            wrappedPrivateKey: "PRIVATE_KEY",
            publicKey: "PUBLIC_KEY",
          },
        },
        access_token: "ACCESS_TOKEN",
        expires_in: 3600,
        refresh_token: "REFRESH_TOKEN",
        scope: "api offline_access",
        token_type: "Bearer",
        userDecryptionOptions: new UserDecryptionOptionsResponse({ HasMasterPassword: true }),
      }),
    );
    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));

    tokenService.decodeAccessToken.calledWith("ACCESS_TOKEN").mockResolvedValue({
      sub: "USER_ID",
      name: "NAME",
      email: "EMAIL",
      premium: false,
    });

    const result = await sut.logIn(credentials);

    expect(result).toBeInstanceOf(AuthResult);
  });

  it("should return an AuthResult on successful 2fa login", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    apiService.postIdentityToken.mockResolvedValueOnce(
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0"],
        TwoFactorProviders2: { 0: null },
        error: "invalid_grant",
        error_description: "Two factor required.",
        email: undefined,
        ssoEmail2faSessionToken: undefined,
      }),
    );

    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));

    await sut.logIn(credentials);

    const twoFactorToken = new TokenTwoFactorRequest(
      TwoFactorProviderType.Authenticator,
      "TWO_FACTOR_TOKEN",
      true,
    );
    apiService.postIdentityToken.mockResolvedValue(
      new IdentityTokenResponse({
        ForcePasswordReset: false,
        Kdf: KdfType.Argon2id,
        KdfIterations: 2,
        KdfMemory: 16,
        KdfParallelism: 1,
        Key: "KEY",
        PrivateKey: "PRIVATE_KEY",
        AccountKeys: {
          publicKeyEncryptionKeyPair: {
            wrappedPrivateKey: "PRIVATE_KEY",
            publicKey: "PUBLIC_KEY",
          },
        },
        access_token: "ACCESS_TOKEN",
        expires_in: 3600,
        refresh_token: "REFRESH_TOKEN",
        scope: "api offline_access",
        token_type: "Bearer",
        userDecryptionOptions: new UserDecryptionOptionsResponse({ HasMasterPassword: true }),
      }),
    );

    tokenService.decodeAccessToken.calledWith("ACCESS_TOKEN").mockResolvedValue({
      sub: "USER_ID",
      name: "NAME",
      email: "EMAIL",
      premium: false,
    });

    const result = await sut.logInTwoFactor(twoFactorToken);

    expect(result).toBeInstanceOf(AuthResult);
  });

  it("should clear the cache if the session has expired (expiration date is in the past)", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    apiService.postIdentityToken.mockResolvedValue(
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0"],
        TwoFactorProviders2: { 0: null },
        error: "invalid_grant",
        error_description: "Two factor required.",
        email: undefined,
        ssoEmail2faSessionToken: undefined,
      }),
    );

    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));

    await sut.logIn(credentials);

    // Override cacheExpiration$ to return an expired date and cacheData$ to return non-null
    loginStrategyCacheService.cacheExpiration$ = of(new Date(Date.now() - 1000 * 60 * 5));
    loginStrategyCacheService.cacheData$ = of({ password: {} as any });

    // Re-create sut so the expired observables take effect in isSessionValid
    sut = new LoginStrategyService(
      accountService,
      masterPasswordService,
      keyService,
      apiService,
      tokenService,
      appIdService,
      platformUtilsService,
      messagingService,
      logService,
      keyConnectorService,
      environmentService,
      twoFactorService,
      i18nService,
      encryptService,
      passwordStrengthService,
      policyService,
      deviceTrustService,
      authRequestService,
      userDecryptionOptionsService,
      stateProvider,
      billingAccountProfileStateService,
      vaultTimeoutSettingsService,
      kdfConfigService,
      configService,
      accountCryptographicStateService,
      passwordPreloginService,
      unlockService,
      loginStrategyCacheService,
      loginStrategySessionTimeoutService,
      legacyCompatKeyService,
    );

    const twoFactorToken = new TokenTwoFactorRequest(
      TwoFactorProviderType.Authenticator,
      "TWO_FACTOR_TOKEN",
      true,
    );

    await expect(sut.logInTwoFactor(twoFactorToken)).rejects.toThrow();
  });

  it("returns an AuthResult on successful new device verification", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    const deviceVerificationOtp = "123456";

    // Setup initial login and device verification response
    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));

    apiService.postIdentityToken.mockResolvedValueOnce(
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0"],
        TwoFactorProviders2: { 0: null },
        error: "invalid_grant",
        error_description: "Two factor required.",
        email: undefined,
        ssoEmail2faSessionToken: undefined,
      }),
    );

    await sut.logIn(credentials);

    // Successful device verification login
    apiService.postIdentityToken.mockResolvedValueOnce(
      new IdentityTokenResponse({
        ForcePasswordReset: false,
        Kdf: KdfType.Argon2id,
        KdfIterations: 2,
        KdfMemory: 16,
        KdfParallelism: 1,
        Key: "KEY",
        PrivateKey: "PRIVATE_KEY",
        AccountKeys: {
          publicKeyEncryptionKeyPair: {
            wrappedPrivateKey: "PRIVATE_KEY",
            publicKey: "PUBLIC_KEY",
          },
        },
        access_token: "ACCESS_TOKEN",
        expires_in: 3600,
        refresh_token: "REFRESH_TOKEN",
        scope: "api offline_access",
        token_type: "Bearer",
        userDecryptionOptions: new UserDecryptionOptionsResponse({ HasMasterPassword: true }),
      }),
    );

    tokenService.decodeAccessToken.calledWith("ACCESS_TOKEN").mockResolvedValue({
      sub: "USER_ID",
      name: "NAME",
      email: "EMAIL",
      premium: false,
    });

    const result = await sut.logInNewDeviceVerification(deviceVerificationOtp);

    expect(result).toBeInstanceOf(AuthResult);
    expect(apiService.postIdentityToken).toHaveBeenCalledWith(
      expect.objectContaining({
        newDeviceOtp: deviceVerificationOtp,
      }),
    );
  });

  it("should start session timeout when logIn returns a 2FA challenge", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    apiService.postIdentityToken.mockResolvedValue(
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0"],
        TwoFactorProviders2: { 0: null },
        error: "invalid_grant",
        error_description: "Two factor required.",
        email: undefined,
        ssoEmail2faSessionToken: undefined,
      }),
    );

    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));

    await sut.logIn(credentials);

    expect(loginStrategySessionTimeoutService.startSessionTimeout).toHaveBeenCalled();
  });

  it("should throw sessionTimeout when logInTwoFactor is called with no cached session", async () => {
    // cacheData$ is null by default — no prior logIn call
    const twoFactorToken = new TokenTwoFactorRequest(
      TwoFactorProviderType.Authenticator,
      "TWO_FACTOR_TOKEN",
      true,
    );

    await expect(sut.logInTwoFactor(twoFactorToken)).rejects.toThrow();
  });

  it("should clear cache when logInTwoFactor throws a non-API error", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));
    apiService.postIdentityToken.mockResolvedValueOnce(
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0"],
        TwoFactorProviders2: { 0: null },
        error: "invalid_grant",
        error_description: "Two factor required.",
        email: undefined,
        ssoEmail2faSessionToken: undefined,
      }),
    );

    await sut.logIn(credentials);

    apiService.postIdentityToken.mockRejectedValueOnce(new Error("Network error"));

    const twoFactorToken = new TokenTwoFactorRequest(
      TwoFactorProviderType.Authenticator,
      "TWO_FACTOR_TOKEN",
      true,
    );

    await expect(sut.logInTwoFactor(twoFactorToken)).rejects.toThrow("Network error");
    expect(loginStrategyCacheService.clearCache).toHaveBeenCalled();
  });

  it("should throw sessionTimeout when logInNewDeviceVerification is called with no cached session", async () => {
    // cacheData$ is null by default — no prior logIn call
    await expect(sut.logInNewDeviceVerification("123456")).rejects.toThrow();
  });

  it("should clear cache when logInNewDeviceVerification throws a non-API error", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));
    apiService.postIdentityToken.mockResolvedValueOnce(
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0"],
        TwoFactorProviders2: { 0: null },
        error: "invalid_grant",
        error_description: "Two factor required.",
        email: undefined,
        ssoEmail2faSessionToken: undefined,
      }),
    );

    await sut.logIn(credentials);

    apiService.postIdentityToken.mockRejectedValueOnce(new Error("Network error"));

    await expect(sut.logInNewDeviceVerification("123456")).rejects.toThrow("Network error");
    expect(loginStrategyCacheService.clearCache).toHaveBeenCalled();
  });

  it("should cancel session timeout when logIn succeeds without 2FA", async () => {
    const credentials = new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD");
    apiService.postIdentityToken.mockResolvedValue(
      new IdentityTokenResponse({
        ForcePasswordReset: false,
        Kdf: KdfType.Argon2id,
        KdfIterations: 2,
        KdfMemory: 16,
        KdfParallelism: 1,
        Key: "KEY",
        PrivateKey: "PRIVATE_KEY",
        AccountKeys: {
          publicKeyEncryptionKeyPair: {
            wrappedPrivateKey: "PRIVATE_KEY",
            publicKey: "PUBLIC_KEY",
          },
        },
        access_token: "ACCESS_TOKEN",
        expires_in: 3600,
        refresh_token: "REFRESH_TOKEN",
        scope: "api offline_access",
        token_type: "Bearer",
        userDecryptionOptions: new UserDecryptionOptionsResponse({ HasMasterPassword: true }),
      }),
    );

    passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));

    tokenService.decodeAccessToken.calledWith("ACCESS_TOKEN").mockResolvedValue({
      sub: "USER_ID",
      name: "NAME",
      email: "EMAIL",
      premium: false,
    });

    await sut.logIn(credentials);

    expect(loginStrategySessionTimeoutService.cancelSessionTimeout).toHaveBeenCalled();
  });

  describe("given a login attempt whose token request was rejected", () => {
    beforeEach(() => {
      apiService.postIdentityToken.mockRejectedValue(
        new ErrorResponse({ message: "Username or password is incorrect." }, 400, true),
      );
    });

    it("clears the login session so no auth type remains", async () => {
      passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));
      await expect(
        sut.logIn(new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD")),
      ).rejects.toBeInstanceOf(ErrorResponse);

      expect(await firstValueFrom(sut.currentAuthType$)).toBeNull();
    });

    it("returns undefined from the password accessors", async () => {
      passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));
      await expect(
        sut.logIn(new PasswordLoginCredentials("EMAIL", "MASTER_PASSWORD")),
      ).rejects.toBeInstanceOf(ErrorResponse);

      expect(await sut.getEmail()).toBeUndefined();
      expect(await sut.getMasterPasswordHash()).toBeUndefined();
    });

    it("returns undefined from the SSO accessors", async () => {
      await expect(
        sut.logIn(
          new SsoLoginCredentials("CODE", "CODE_VERIFIER", "REDIRECT_URL", "ORG_ID", "EMAIL"),
        ),
      ).rejects.toBeInstanceOf(ErrorResponse);

      expect(await sut.getEmail()).toBeUndefined();
      expect(await sut.getSsoEmail2FaSessionToken()).toBeUndefined();
    });

    it("returns undefined from the auth request accessors", async () => {
      await expect(
        sut.logIn(new AuthRequestLoginCredentials("EMAIL", "ACCESS_CODE", "AUTH_REQUEST_ID", null)),
      ).rejects.toBeInstanceOf(ErrorResponse);

      expect(await sut.getEmail()).toBeUndefined();
      expect(await sut.getAccessCode()).toBeUndefined();
      expect(await sut.getAuthRequestId()).toBeUndefined();
    });
  });

  // Keykeeper: account recovery's steps on the token endpoint (DESIGN.md, "The
  // recovery code (D47.1)" and "A lost second step (D47.4)"). The sign-in's
  // data stays while a further step needs it, and goes once the wait starts.
  describe("Keykeeper: account recovery", () => {
    const ID = "6f1c2a9e-1b2c-4d5e-8f90-1234567890ab";
    const TOKEN = "Qm9vYmFyYmF6cXV4cXV1eHF1dXhxdXV4cXV1eHF1dXg";
    const stage = (KeykeeperRecovery: Record<string, unknown>) =>
      new ErrorResponse({ error: "invalid_grant", KeykeeperRecovery }, 400, true);
    const emailStage = (kind = "code") =>
      stage({ id: ID, token: TOKEN, kind, stage: "email", emailTo: "an**@example.test" });
    const waitingStage = (kind = "code") =>
      stage({
        id: ID,
        kind,
        stage: "waiting",
        endsAt: "2026-12-29T10:42:00.000000Z",
        endsTwoStep: kind === "second-step",
      });
    const twoFactorRequired = () =>
      new IdentityTwoFactorResponse({
        TwoFactorProviders: ["0", "7"],
        TwoFactorProviders2: { 0: null, 7: { challenge: "c" } },
        error: "invalid_grant",
        error_description: "Two factor required.",
        KeykeeperRecovery: { stage: "second-step", lostSecondStep: true },
      });

    beforeEach(() => {
      appIdService.getAppId.mockResolvedValue("DEVICE_ID");
      passwordPreloginService.getPreloginData$.mockReturnValue(of(argon2PreloginData));
    });

    it("builds the recovery code's strategy and keeps its data for the code by email", async () => {
      apiService.postIdentityToken.mockRejectedValueOnce(emailStage());

      const result = await sut.logIn(
        new KeykeeperRecoveryCodeLoginCredentials("ana@x.test", "PROOF"),
      );

      expect(result.keykeeperRecovery?.stage).toBe("email");
      expect(await firstValueFrom(sut.currentAuthType$)).toBe(
        AuthenticationType.KeykeeperRecoveryCode,
      );
      expect(await sut.getEmail()).toBe("ana@x.test");
      expect(loginStrategySessionTimeoutService.startSessionTimeout).toHaveBeenCalled();

      apiService.postIdentityToken.mockRejectedValueOnce(waitingStage());
      const waiting = await sut.logInKeykeeperRecovery({ emailCode: "12345678" });

      expect(waiting.keykeeperRecovery?.stage).toBe("waiting");
      const form = (apiService.postIdentityToken.mock.lastCall![0] as any).toIdentityToken("web");
      expect(form).toMatchObject({
        grant_type: "keykeeper_recovery_code",
        keykeeperRecoveryId: ID,
        keykeeperRecoveryToken: TOKEN,
        keykeeperRecoveryEmailCode: "12345678",
      });
      // The wait needs nothing more from this sign-in: its data, the proof with it, is gone.
      expect(await firstValueFrom(sut.currentAuthType$)).toBeNull();
    });

    it("keeps the data through the second step, and after it for the code by email", async () => {
      apiService.postIdentityToken.mockResolvedValueOnce(twoFactorRequired());
      const first = await sut.logIn(
        new KeykeeperRecoveryCodeLoginCredentials("ana@x.test", "PROOF"),
      );
      expect(first.requiresTwoFactor).toBe(true);

      apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
      const result = await sut.logInTwoFactor(
        new TokenTwoFactorRequest(TwoFactorProviderType.Authenticator, "123456", false),
      );

      expect(result.keykeeperRecovery?.stage).toBe("email");
      expect(await firstValueFrom(sut.currentAuthType$)).toBe(
        AuthenticationType.KeykeeperRecoveryCode,
      );
    });

    it("keeps the data after a wrong email code, to try again", async () => {
      apiService.postIdentityToken.mockRejectedValueOnce(emailStage());
      await sut.logIn(new KeykeeperRecoveryCodeLoginCredentials("ana@x.test", "PROOF"));

      const wrong = new ErrorResponse(
        { message: "That code didn't work. Check the email and try again." },
        400,
        true,
      );
      apiService.postIdentityToken.mockRejectedValueOnce(wrong);

      await expect(sut.logInKeykeeperRecovery({ emailCode: "00000000" })).rejects.toBe(wrong);
      expect(await firstValueFrom(sut.currentAuthType$)).toBe(
        AuthenticationType.KeykeeperRecoveryCode,
      );
    });

    it("starts a password sign-in's lost second step and keeps its data for the code", async () => {
      apiService.postIdentityToken.mockResolvedValueOnce(twoFactorRequired());
      await sut.logIn(new PasswordLoginCredentials("ana@x.test", "MASTER_PASSWORD"));

      apiService.postIdentityToken.mockRejectedValueOnce(emailStage("second-step"));
      const result = await sut.logInKeykeeperRecovery({ lostSecondStep: true });

      expect(result.keykeeperRecovery).toMatchObject({ stage: "email", kind: "second-step" });
      const form = (apiService.postIdentityToken.mock.lastCall![0] as any).toIdentityToken("web");
      expect(form).toMatchObject({
        grant_type: "password",
        username: "ana@x.test",
        keykeeperLostSecondStep: "start",
      });
      expect(form).not.toHaveProperty("twoFactorToken");
      expect(await firstValueFrom(sut.currentAuthType$)).toBe(AuthenticationType.Password);
    });

    it("refuses a step without a sign-in in progress", async () => {
      await expect(sut.logInKeykeeperRecovery({ emailCode: "12345678" })).rejects.toThrow();
      expect(apiService.postIdentityToken).not.toHaveBeenCalled();
    });

    // Keykeeper: finishing after the wait (DESIGN.md, "Finishing"), through the
    // recovery code's strategy, which these tests stand in for; nothing of it
    // stays in the login cache, whatever it answers.
    describe("finishing", () => {
      const finish = {
        email: "ana@x.test",
        masterPassword: "seven owls hum softly at dawn",
        recovery: { id: ID, token: TOKEN },
        proof: "PROOF",
        session: { token: "SESSION", expiresIn: 900, challenge: "CHALLENGE" },
        values: {
          masterPasswordHash: "HASH",
          key: "2.a|b|c",
          kdf: { kdfType: 0, iterations: 600000 },
          recoveryCodeProofHash: "PROOF_HASH",
          recoveryCodeWrap: "2.d|e|f",
        },
        sign: async () => "SIGNATURE",
      };

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("finishes through the recovery code's strategy and keeps nothing after", async () => {
        const signedIn = new AuthResult();
        signedIn.userId = "user-1" as UserId;
        const finishing = jest
          .spyOn(KeykeeperRecoveryCodeLoginStrategy.prototype, "finishKeykeeperRecovery")
          .mockImplementation(async function (this: KeykeeperRecoveryCodeLoginStrategy) {
            expect(this).toBeInstanceOf(KeykeeperRecoveryCodeLoginStrategy);
            return signedIn;
          });

        const result = await sut.logInKeykeeperRecoveryFinish(finish);

        expect(result).toBe(signedIn);
        expect(finishing).toHaveBeenCalledWith(finish);
        expect(loginStrategyCacheService.setCacheData).not.toHaveBeenCalled();
        expect(await firstValueFrom(sut.currentAuthType$)).toBeNull();
      });

      it("keeps nothing after a refusal either", async () => {
        const refusal = new ErrorResponse(
          { message: "This request has ended. Start again." },
          400,
          true,
        );
        jest
          .spyOn(KeykeeperRecoveryCodeLoginStrategy.prototype, "finishKeykeeperRecovery")
          .mockRejectedValue(refusal);

        await expect(sut.logInKeykeeperRecoveryFinish(finish)).rejects.toBe(refusal);
        expect(loginStrategyCacheService.setCacheData).not.toHaveBeenCalled();
        expect(await firstValueFrom(sut.currentAuthType$)).toBeNull();
      });

      it("persists KeykeeperRecovered on disk only when another device recovered", async () => {
        appIdService.getAppId.mockResolvedValue("this-device");
        const otherSignedIn = new AuthResult();
        otherSignedIn.userId = "user-1" as UserId;
        otherSignedIn.keykeeperRecovered = {
          id: "rec-other",
          kind: "code",
          device: "An app on Android",
          deviceIdentifier: "other-device",
          at: "2026-12-25T10:45:00.000000Z",
        };
        jest
          .spyOn(KeykeeperRecoveryCodeLoginStrategy.prototype, "finishKeykeeperRecovery")
          .mockResolvedValueOnce(otherSignedIn);

        await sut.logInKeykeeperRecoveryFinish(finish);
        expect(await firstValueFrom(stateProvider.get(KEYKEEPER_PENDING_RECOVERED).state$)).toEqual(
          {
            "user-1": otherSignedIn.keykeeperRecovered,
          },
        );
      });
    });
  });
});
