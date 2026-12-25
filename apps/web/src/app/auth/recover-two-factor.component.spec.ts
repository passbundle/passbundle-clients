import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router, provideRouter } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import {
  LoginStrategyServiceAbstraction,
  LoginSuccessHandlerService,
  PasswordLoginCredentials,
} from "@bitwarden/auth/common";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { DialogService, ToastService } from "@bitwarden/components";

import { RecoverTwoFactorComponent } from "./recover-two-factor.component";

describe("RecoverTwoFactorComponent", () => {
  let component: RecoverTwoFactorComponent;
  let fixture: ComponentFixture<RecoverTwoFactorComponent>;
  let mockRouter: MockProxy<Router>;
  let mockI18nService: MockProxy<I18nService>;
  let mockLoginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let mockToastService: MockProxy<ToastService>;
  let mockLoginSuccessHandlerService: MockProxy<LoginSuccessHandlerService>;
  let mockLogService: MockProxy<LogService>;
  let mockValidationService: MockProxy<ValidationService>;

  beforeEach(async () => {
    mockI18nService = mock<I18nService>();
    mockLoginStrategyService = mock<LoginStrategyServiceAbstraction>();
    mockToastService = mock<ToastService>();
    mockLoginSuccessHandlerService = mock<LoginSuccessHandlerService>();
    mockLogService = mock<LogService>();
    mockValidationService = mock<ValidationService>();

    await TestBed.configureTestingModule({
      imports: [RecoverTwoFactorComponent],
      providers: [
        provideRouter([]),
        { provide: I18nService, useValue: mockI18nService },
        { provide: LoginStrategyServiceAbstraction, useValue: mockLoginStrategyService },
        { provide: ToastService, useValue: mockToastService },
        { provide: LoginSuccessHandlerService, useValue: mockLoginSuccessHandlerService },
        { provide: LogService, useValue: mockLogService },
        { provide: ValidationService, useValue: mockValidationService },
        { provide: DialogService, useValue: mock<DialogService>() },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: of({ getWebVaultUrl: () => "https://vault.example.test" }),
          },
        },
      ],
    }).compileComponents();

    mockRouter = TestBed.inject(Router) as MockProxy<Router>;
    jest.spyOn(mockRouter, "navigate");

    fixture = TestBed.createComponent(RecoverTwoFactorComponent);
    component = fixture.componentInstance;
  });

  describe("handleRecoveryLogin", () => {
    let email: string;
    let recoveryCode: string;

    beforeEach(() => {
      email = "test@example.com";
      recoveryCode = "testRecoveryCode";
    });

    afterEach(() => {
      jest.resetAllMocks();
    });

    it("should log in successfully and navigate to the two-factor settings page", async () => {
      // Arrange
      const authResult = new AuthResult();
      mockLoginStrategyService.logIn.mockResolvedValue(authResult);

      // Act
      await component["loginWithRecoveryCode"](email, recoveryCode);

      // Assert
      expect(mockLoginStrategyService.logIn).toHaveBeenCalledWith(
        expect.any(PasswordLoginCredentials),
      );
      expect(mockToastService.showToast).toHaveBeenCalledWith({
        variant: "success",
        title: "",
        message: mockI18nService.t("youHaveBeenLoggedIn"),
      });
      expect(mockRouter.navigate).toHaveBeenCalledWith(["/settings/security/two-factor"]);
    });

    // Keykeeper: an answer that isn't a sign-in yet goes where the sign-in
    // page sends it, and the page never says "signed in" for it.
    describe("an answer that isn't a sign-in yet", () => {
      const notSignedIn = () => {
        expect(mockToastService.showToast).not.toHaveBeenCalledWith(
          expect.objectContaining({ variant: "success" }),
        );
        expect(mockLoginSuccessHandlerService.run).not.toHaveBeenCalled();
        expect(mockRouter.navigate).not.toHaveBeenCalledWith(["/settings/security/two-factor"]);
      };

      afterEach(() => sessionStorage.clear());

      it("goes to set up two-step login where a company requires it", async () => {
        const authResult = new AuthResult();
        authResult.keykeeperTwoStepSetup = {
          token: "setup-token",
          requiredBy: ["Acme Dental"],
          message: "Acme Dental requires two-step login for your role.",
          email: email,
          masterPasswordHash: "hash",
        };
        mockLoginStrategyService.logIn.mockResolvedValue(authResult);

        await component["loginWithRecoveryCode"](email, recoveryCode);

        expect(mockRouter.navigate).toHaveBeenCalledWith(["/two-step-setup"]);
        notSignedIn();
      });

      it("goes to the new-device check", async () => {
        const authResult = new AuthResult();
        authResult.requiresDeviceVerification = true;
        mockLoginStrategyService.logIn.mockResolvedValue(authResult);

        await component["loginWithRecoveryCode"](email, recoveryCode);

        expect(mockRouter.navigate).toHaveBeenCalledWith(["/device-verification"]);
        notSignedIn();
      });

      it("goes to link single sign-on", async () => {
        const authResult = new AuthResult();
        authResult.ssoOrganizationIdentifier = "acme";
        authResult.keykeeperSsoLinkSession = "link-token";
        mockLoginStrategyService.logIn.mockResolvedValue(authResult);

        await component["loginWithRecoveryCode"](email, recoveryCode);

        expect(mockRouter.navigate).toHaveBeenCalledWith(["/sso-link"], {
          queryParams: { identifier: "acme" },
        });
        notSignedIn();
      });

      it("goes to two-step login when it asks for it", async () => {
        const authResult = new AuthResult();
        authResult.twoFactorProviders = { 0: {} };
        mockLoginStrategyService.logIn.mockResolvedValue(authResult);

        await component["loginWithRecoveryCode"](email, recoveryCode);

        expect(mockRouter.navigate).toHaveBeenCalledWith(["/2fa"]);
        notSignedIn();
      });
    });

    it("should log an error and set an inline error on the recoveryCode form control upon receiving an ErrorResponse due to an invalid token", async () => {
      // Arrange
      const error = new ErrorResponse("mockError", 400);
      error.message = "Two-step token is invalid";
      mockLoginStrategyService.logIn.mockRejectedValue(error);

      const recoveryCodeControl = component.formGroup.get("recoveryCode");
      jest.spyOn(recoveryCodeControl, "setErrors");
      mockI18nService.t.mockReturnValue("Invalid recovery code");

      // Act
      await component["loginWithRecoveryCode"](email, recoveryCode);

      // Assert
      expect(mockLogService.error).toHaveBeenCalledWith(
        "Error logging in automatically: ",
        error.message,
      );
      expect(recoveryCodeControl.setErrors).toHaveBeenCalledWith({
        invalidRecoveryCode: { message: "Invalid recovery code" },
      });
    });

    // Keykeeper: the new-device check's refusal says what to do, so it stays
    // on the page, not in a toast that goes away.
    it("keeps the new-device check's refusal on the page", async () => {
      // Arrange
      const refusal =
        "Your organization requires two-step login for your role, so this device needs approval from another device where you're signed in, and none is. Sign in on a device you've used before.";
      const error = new ErrorResponse("mockError", 400);
      error.message = refusal;
      mockLoginStrategyService.logIn.mockRejectedValue(error);

      const recoveryCodeControl = component.formGroup.get("recoveryCode");
      jest.spyOn(recoveryCodeControl, "setErrors");

      // Act
      await component["loginWithRecoveryCode"](email, recoveryCode);

      // Assert
      expect(recoveryCodeControl.setErrors).toHaveBeenCalledWith({
        keykeeperNewDeviceRefused: { message: refusal },
      });
      expect(mockValidationService.showError).not.toHaveBeenCalled();
    });

    it("should log an error and show validation but not set an inline error on the recoveryCode form control upon receiving some other ErrorResponse", async () => {
      // Arrange
      const error = new ErrorResponse("mockError", 400);
      error.message = "Some other error";
      mockLoginStrategyService.logIn.mockRejectedValue(error);

      const recoveryCodeControl = component.formGroup.get("recoveryCode");
      jest.spyOn(recoveryCodeControl, "setErrors");

      // Act
      await component["loginWithRecoveryCode"](email, recoveryCode);

      // Assert
      expect(mockLogService.error).toHaveBeenCalledWith(
        "Error logging in automatically: ",
        error.message,
      );
      expect(mockValidationService.showError).toHaveBeenCalledWith(error.message);
      expect(recoveryCodeControl.setErrors).not.toHaveBeenCalled();
    });

    it("should log an error and show validation upon receiving a non-ErrorResponse error", async () => {
      // Arrange
      const error = new Error("Generic error");
      mockLoginStrategyService.logIn.mockRejectedValue(error);

      // Act
      await component["loginWithRecoveryCode"](email, recoveryCode);

      // Assert
      expect(mockLogService.error).toHaveBeenCalledWith("Error logging in automatically: ", error);
      expect(mockValidationService.showError).toHaveBeenCalledWith(error);
    });
  });
});
