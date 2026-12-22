import { ActivatedRoute, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import { PremiumInterestStateService } from "@bitwarden/angular/billing/services/premium-interest/premium-interest-state.service.abstraction";
import { AccountApiService } from "@bitwarden/common/auth/abstractions/account-api.service";
import { DeepLinkRedirectService } from "@bitwarden/common/auth/deep-link-redirect";
import { rememberSignupCode, signupCodeFor } from "@bitwarden/common/auth/keykeeper/signup-code";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { RegisterFinishRequest } from "@bitwarden/common/auth/models/request/registration/register-finish.request";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import {
  MasterKeyWrappedUserKey,
  MasterPasswordAuthenticationHash,
  MasterPasswordSalt,
  MasterPasswordUnlockData,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { SdkService } from "@bitwarden/common/platform/abstractions/sdk/sdk.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { UserId } from "@bitwarden/common/types/guid";
import { MasterKey, UserKey } from "@bitwarden/common/types/key";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { AnonLayoutWrapperDataService, ToastService } from "@bitwarden/components";
// eslint-disable-next-line no-restricted-imports
import {
  DEFAULT_KDF_CONFIG,
  EncString,
  EncryptService,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { LoginStrategyServiceAbstraction, LoginSuccessHandlerService } from "../../../common";
import { PasswordInputResult } from "../../input-password/password-input-result";

import { DefaultRegistrationFinishService } from "./default-registration-finish.service";
import { RegistrationFinishComponent } from "./registration-finish.component";
import { RegistrationFinishService } from "./registration-finish.service";

const EMAIL = "pat@example.com";
const salt = EMAIL as MasterPasswordSalt;

const passwordInputResult: PasswordInputResult = {
  newPassword: "a long new password",
  kdfConfig: DEFAULT_KDF_CONFIG,
  newPasswordHint: "",
  salt,
};

// Keykeeper: an invite or referral code given at sign-up, sent with the last
// step and redeemed once the account is saved (DESIGN.md, "Perks, referral
// codes and the price lock").
describe("an invite or referral code at sign-up's last step", () => {
  describe("DefaultRegistrationFinishService", () => {
    let accountApiService: MockProxy<AccountApiService>;
    let service: DefaultRegistrationFinishService;

    beforeEach(() => {
      const legacyCompatKeyService = mock<LegacyCompatKeyService>();
      const masterPasswordService = mock<MasterPasswordServiceAbstraction>();
      const configService = mock<ConfigService>();
      accountApiService = mock<AccountApiService>();

      const userKey = new SymmetricCryptoKey(new Uint8Array(64)) as UserKey;
      legacyCompatKeyService.makeMasterKey.mockResolvedValue(
        new SymmetricCryptoKey(new Uint8Array(64)) as MasterKey,
      );
      legacyCompatKeyService.makeUserKey.mockResolvedValue([userKey, new EncString("userKey")]);
      legacyCompatKeyService.makeKeyPair.mockResolvedValue(["publicKey", new EncString("private")]);
      masterPasswordService.makeMasterPasswordAuthenticationData.mockResolvedValue({
        salt,
        kdf: DEFAULT_KDF_CONFIG,
        masterPasswordAuthenticationHash: "authHash" as MasterPasswordAuthenticationHash,
      });
      masterPasswordService.makeMasterPasswordUnlockData.mockResolvedValue(
        new MasterPasswordUnlockData(
          salt,
          DEFAULT_KDF_CONFIG,
          "wrapped" as MasterKeyWrappedUserKey,
        ),
      );
      configService.getFeatureFlag.mockResolvedValue(false);
      // Seals the account's quantum-safe private form, which every sign-up sends.
      const encryptService = mock<EncryptService>();
      encryptService.encryptBytes.mockResolvedValue({
        encryptedString: "2.hybrid|private|form",
      } as EncString);

      service = new DefaultRegistrationFinishService(
        legacyCompatKeyService,
        accountApiService,
        masterPasswordService,
        configService,
        mock<SdkService>(),
        encryptService,
      );
    });

    const sent = () => accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;

    it("sends the code given at sign-up", async () => {
      accountApiService.registerFinish.mockResolvedValue(undefined);

      await service.finishRegistration(
        EMAIL,
        passwordInputResult,
        "email-token",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "FAMILY",
      );

      expect(sent().keykeeperCode).toBe("FAMILY");
      expect(JSON.parse(JSON.stringify(sent()))).toMatchObject({ keykeeperCode: "FAMILY" });
    });

    it("leaves the field out when no code was given", async () => {
      accountApiService.registerFinish.mockResolvedValue(undefined);

      await service.finishRegistration(EMAIL, passwordInputResult, "email-token");

      expect("keykeeperCode" in sent()).toBe(false);
      expect(JSON.stringify(sent())).not.toContain("keykeeperCode");
    });

    it("answers what the server said about the code", async () => {
      // Upstream's type calls the answer void; the server's answer says what happened to the code.
      accountApiService.registerFinish.mockResolvedValue({
        object: "register",
        keykeeperCode: { applied: false, message: "That code has been used up." },
      } as unknown as void);

      await expect(
        service.finishRegistration(
          EMAIL,
          passwordInputResult,
          "email-token",
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          "FAMILY",
        ),
      ).resolves.toEqual({ applied: false, message: "That code has been used up." });
    });

    it("answers nothing about a code where the server says nothing", async () => {
      accountApiService.registerFinish.mockResolvedValue(undefined);

      await expect(
        service.finishRegistration(EMAIL, passwordInputResult, "email-token"),
      ).resolves.toBeUndefined();
    });
  });

  describe("RegistrationFinishComponent", () => {
    let registrationFinishService: MockProxy<RegistrationFinishService>;
    let toastService: MockProxy<ToastService>;
    let validationService: MockProxy<ValidationService>;
    let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
    let component: RegistrationFinishComponent;

    beforeEach(() => {
      localStorage.clear();
      registrationFinishService = mock<RegistrationFinishService>();
      toastService = mock<ToastService>();
      validationService = mock<ValidationService>();
      loginStrategyService = mock<LoginStrategyServiceAbstraction>();
      const signedIn = new AuthResult();
      signedIn.userId = "user-1" as UserId;
      signedIn.masterPassword = null;
      loginStrategyService.logIn.mockResolvedValue(signedIn);
      const i18nService = mock<I18nService>();
      i18nService.t.mockImplementation((key: string, ...values: unknown[]) =>
        key.startsWith("keykeeper") ? translate(key, ...values.map(String)) : key,
      );

      component = new RegistrationFinishComponent(
        mock<ActivatedRoute>(),
        mock<Router>(),
        toastService,
        i18nService,
        registrationFinishService,
        validationService,
        mock<AccountApiService>(),
        loginStrategyService,
        mock<LogService>(),
        mock<AnonLayoutWrapperDataService>(),
        mock<LoginSuccessHandlerService>(),
        mock<PremiumInterestStateService>(),
        mock<DeepLinkRedirectService>(),
        mock<OrganizationInviteService>(),
      );
      component.email = EMAIL;
      component.emailVerificationToken = "email-token";
    });

    it("sends the code kept for the address, and forgets it once the account is made", async () => {
      rememberSignupCode(EMAIL, "FAMILY");
      registrationFinishService.finishRegistration.mockResolvedValue({
        applied: true,
        kind: "perk",
      });

      await component.handlePasswordFormSubmit(passwordInputResult);

      expect(registrationFinishService.finishRegistration).toHaveBeenCalledWith(
        EMAIL,
        passwordInputResult,
        "email-token",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "FAMILY",
      );
      expect(toastService.showToast).toHaveBeenCalledWith({
        variant: "success",
        title: null,
        message: "newAccountCreated2",
      });
      expect(signupCodeFor(EMAIL)).toBeNull();
      expect(loginStrategyService.logIn).toHaveBeenCalled();
    });

    it("sends no code where none was kept for the address", async () => {
      rememberSignupCode("someone-else@example.com", "FAMILY");
      registrationFinishService.finishRegistration.mockResolvedValue(undefined);

      await component.handlePasswordFormSubmit(passwordInputResult);

      const args = registrationFinishService.finishRegistration.mock.calls[0];
      expect(args[9]).toBeUndefined();
    });

    it("says the account is ready but the code couldn't be used, and why", async () => {
      rememberSignupCode(EMAIL, "FAMILY");
      registrationFinishService.finishRegistration.mockResolvedValue({
        applied: false,
        message: "That code has been used up.",
      });

      await component.handlePasswordFormSubmit(passwordInputResult);

      expect(toastService.showToast).toHaveBeenCalledTimes(1);
      expect(toastService.showToast).toHaveBeenCalledWith({
        variant: "warning",
        title: null,
        message:
          "Your account is ready, but the code couldn't be used: That code has been used up.",
      });
      // The account was made: it signs in as usual, and the code is done with.
      expect(loginStrategyService.logIn).toHaveBeenCalled();
      expect(signupCodeFor(EMAIL)).toBeNull();
    });

    it("says so without a reason where the server gave none", async () => {
      registrationFinishService.finishRegistration.mockResolvedValue({
        applied: false,
        message: null,
      });

      await component.handlePasswordFormSubmit(passwordInputResult);

      expect(toastService.showToast).toHaveBeenCalledWith({
        variant: "warning",
        title: null,
        message: "Your account is ready, but the code couldn't be used.",
      });
    });

    it("keeps the code when the account couldn't be made, for another try", async () => {
      rememberSignupCode(EMAIL, "FAMILY");
      registrationFinishService.finishRegistration.mockRejectedValue(new Error("Offline"));

      await component.handlePasswordFormSubmit(passwordInputResult);

      expect(validationService.showError).toHaveBeenCalled();
      expect(toastService.showToast).not.toHaveBeenCalled();
      expect(signupCodeFor(EMAIL)).toBe("FAMILY");
    });
  });
});
