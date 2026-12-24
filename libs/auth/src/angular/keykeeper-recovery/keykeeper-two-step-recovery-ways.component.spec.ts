// Keykeeper: account recovery's ways out of upstream's two-step screen
// (DESIGN.md, "The recovery code (D47.1)", "Using it", step 3, and "A lost
// second step (D47.4)").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { LoginStrategyServiceAbstraction } from "@bitwarden/auth/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AuthenticationType } from "@bitwarden/common/auth/enums/authentication-type";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";
import { KeykeeperTwoStepRecoveryWaysComponent } from "./keykeeper-two-step-recovery-ways.component";

describe("KeykeeperTwoStepRecoveryWaysComponent", () => {
  let fixture: ComponentFixture<KeykeeperTwoStepRecoveryWaysComponent>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let api: MockProxy<ApiService>;
  let router: MockProxy<Router>;
  let recovery: KeykeeperRecoveryService;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector(`[data-testid="${id}"]`);

  async function render(
    authType: AuthenticationType,
    options: { lostSecondStep?: boolean; sendsEmail?: boolean } = {},
  ) {
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    loginStrategyService.currentAuthType$ = new BehaviorSubject<AuthenticationType | null>(
      authType,
    );
    api = mock<ApiService>();
    api.send.mockResolvedValue({ keykeeper: { sendsEmail: options.sendsEmail ?? true } });
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepRecoveryWaysComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: ApiService, useValue: api },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    recovery = TestBed.inject(KeykeeperRecoveryService);
    recovery.begin("ana@example.test", "code");
    await recovery.record({
      stage: "second-step",
      lostSecondStep: options.lostSecondStep ?? false,
    });
    fixture = TestBed.createComponent(KeykeeperTwoStepRecoveryWaysComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  describe("on the recovery code's second step", () => {
    it('offers "I lost my second step too" where the server allows it', async () => {
      await render(AuthenticationType.KeykeeperRecoveryCode, { lostSecondStep: true });

      expect(byId("keykeeper-lost-second-step-too")?.textContent?.trim()).toBe(
        "I lost my second step too",
      );
      expect(byId("keykeeper-lost-second-step")).toBeNull();
    });

    it("doesn't offer it where the server doesn't (no email, or a two-step rule)", async () => {
      await render(AuthenticationType.KeykeeperRecoveryCode, { lostSecondStep: false });

      expect(byId("keykeeper-lost-second-step-too")).toBeNull();
      expect(byId("keykeeper-lost-second-step")).toBeNull();
    });

    it("sends the first step again without the second step, and goes on to the code by email", async () => {
      await render(AuthenticationType.KeykeeperRecoveryCode, { lostSecondStep: true });
      const emailStage = new AuthResult();
      emailStage.keykeeperRecovery = {
        stage: "email",
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "code",
        emailTo: "an**@example.test",
        expiresAt: null,
      };
      loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(emailStage);

      (byId("keykeeper-lost-second-step-too") as HTMLButtonElement).click();
      await fixture.whenStable();

      expect(loginStrategyService.logInKeykeeperRecovery).toHaveBeenCalledWith({
        lostSecondStep: true,
      });
      expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.emailCode]);
    });

    it("says the server's refusal", async () => {
      await render(AuthenticationType.KeykeeperRecoveryCode, { lostSecondStep: true });
      loginStrategyService.logInKeykeeperRecovery.mockRejectedValue(
        new ErrorResponse(
          {
            message:
              "This server stopped sending email, so recovering a lost second step is off until it does. Your recovery code still works.",
          },
          400,
          true,
        ),
      );

      (byId("keykeeper-lost-second-step-too") as HTMLButtonElement).click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(byId("keykeeper-two-step-recovery-error")?.textContent?.trim()).toBe(
        "This server stopped sending email, so recovering a lost second step is off until it does. Your recovery code still works.",
      );
      expect(router.navigate).not.toHaveBeenCalled();
    });
  });

  describe("after a password sign-in", () => {
    it('offers "I lost my second step" on a server that sends email', async () => {
      await render(AuthenticationType.Password, { sendsEmail: true });

      expect(byId("keykeeper-lost-second-step")?.textContent?.trim()).toBe("I lost my second step");
      expect(byId("keykeeper-lost-second-step-too")).toBeNull();
      expect(api.send).toHaveBeenCalledWith("GET", "/config", null, false, true);
    });

    it("doesn't offer it on a server that sends no email", async () => {
      await render(AuthenticationType.Password, { sendsEmail: false });

      expect(byId("keykeeper-lost-second-step")).toBeNull();
    });

    it("opens its page", async () => {
      await render(AuthenticationType.Password, { sendsEmail: true });

      (byId("keykeeper-lost-second-step") as HTMLButtonElement).click();
      await fixture.whenStable();

      expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.lostSecondStep]);
    });
  });

  it("offers neither after single sign-on", async () => {
    await render(AuthenticationType.Sso, { sendsEmail: true, lostSecondStep: true });

    expect(byId("keykeeper-lost-second-step")).toBeNull();
    expect(byId("keykeeper-lost-second-step-too")).toBeNull();
  });
});
