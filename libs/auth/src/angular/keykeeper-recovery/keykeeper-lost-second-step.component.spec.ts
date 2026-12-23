// Keykeeper: "I lost my second step" (DESIGN.md, "A lost second step
// (D47.4)"): the two-step recovery code first, then the password sign-in
// again without a second step, which goes on to the code by email.

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import {
  LoginStrategyServiceAbstraction,
  LoginSuccessHandlerService,
} from "@bitwarden/auth/common";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ClientType } from "@bitwarden/common/enums";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserId } from "@bitwarden/common/types/guid";
// eslint-disable-next-line no-restricted-imports
import { DialogService } from "@bitwarden/components";

import { KeykeeperLostSecondStepComponent } from "./keykeeper-lost-second-step.component";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

const EMAIL = "ana@example.test";

describe("KeykeeperLostSecondStepComponent", () => {
  let fixture: ComponentFixture<KeykeeperLostSecondStepComponent>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let loginSuccessHandlerService: MockProxy<LoginSuccessHandlerService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let router: MockProxy<Router>;
  let recovery: KeykeeperRecoveryService;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent?.trim();

  async function render(clientType: ClientType = ClientType.Web, email = EMAIL) {
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    loginStrategyService.getEmail.mockResolvedValue(email);
    loginSuccessHandlerService = mock<LoginSuccessHandlerService>();
    platformUtilsService = mock<PlatformUtilsService>();
    platformUtilsService.getClientType.mockReturnValue(clientType);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    const env = mock<Environment>();
    env.getWebVaultUrl.mockReturnValue("https://vault.example.test");

    await TestBed.configureTestingModule({
      imports: [KeykeeperLostSecondStepComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: LoginSuccessHandlerService, useValue: loginSuccessHandlerService },
        { provide: DialogService, useValue: mock<DialogService>() },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: EnvironmentService, useValue: { environment$: new BehaviorSubject(env) } },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    recovery = TestBed.inject(KeykeeperRecoveryService);
    fixture = TestBed.createComponent(KeykeeperLostSecondStepComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("sweeps what a recovery's release gave out of storage once past its end, when it opens", async () => {
    const sweep = jest.spyOn(KeykeeperRecoveryService.prototype, "sweep");

    await render();

    expect(sweep).toHaveBeenCalled();
    sweep.mockRestore();
  });

  it("offers the two-step recovery code first", async () => {
    await render();

    expect(el().textContent).toContain(
      "If you have your two-step recovery code, use it instead: it works at once.",
    );
    expect(text("keykeeper-lost-second-step-use-code")).toBe("Use my two-step recovery code");
    expect(recovery.inProgress()).toMatchObject({ email: EMAIL, kind: "second-step" });
  });

  it("opens upstream's two-step recovery code page", async () => {
    await render(ClientType.Web);
    (byId("keykeeper-lost-second-step-use-code") as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(router.navigate).toHaveBeenCalledWith(["/recover-2fa"]);
  });

  it("opens it in the web vault from the extension", async () => {
    await render(ClientType.Browser);
    (byId("keykeeper-lost-second-step-use-code") as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(platformUtilsService.launchUri).toHaveBeenCalledWith(
      "https://vault.example.test/#/recover-2fa",
    );
  });

  it("starts the request and goes on to the code by email", async () => {
    await render();
    const emailStage = new AuthResult();
    emailStage.keykeeperRecovery = {
      stage: "email",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "second-step",
      emailTo: "an**@example.test",
      expiresAt: null,
    };
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(emailStage);

    await (fixture.componentInstance as any).start();

    expect(loginStrategyService.logInKeykeeperRecovery).toHaveBeenCalledWith({
      lostSecondStep: true,
    });
    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.emailCode]);
    expect(recovery.inProgress()).toMatchObject({ id: RECOVERY_ID, emailTo: "an**@example.test" });
  });

  it.each([
    "This account is set to Strict, so this way back is off.",
    "This server can't send email, so these ways back aren't available here. Use your recovery code, or ask whoever runs this server to set up email.",
    "Contoso requires two-step login for your role, so it can't be skipped. Ask an admin of Contoso for help.",
  ])("says the server's refusal: %s", async (sentence) => {
    await render();
    loginStrategyService.logInKeykeeperRecovery.mockRejectedValue(
      new ErrorResponse({ message: sentence }, 400, true),
    );

    await (fixture.componentInstance as any).start();
    fixture.detectChanges();

    expect(text("keykeeper-lost-second-step-error")).toBe(sentence);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("signs in an account the server lets in without a second step", async () => {
    await render();
    const signedIn = new AuthResult();
    signedIn.userId = "user-1" as UserId;
    signedIn.masterPassword = "master password";
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(signedIn);

    await (fixture.componentInstance as any).start();

    expect(loginSuccessHandlerService.run).toHaveBeenCalledWith("user-1", "master password");
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it("goes back to sign-in without a password sign-in in progress", async () => {
    await render(ClientType.Web, "");

    expect(router.navigate).toHaveBeenCalledWith(["/login"]);
  });
});
