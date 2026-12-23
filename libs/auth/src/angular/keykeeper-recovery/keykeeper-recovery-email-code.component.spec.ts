// Keykeeper: the code by email (DESIGN.md, "The recovery code (D47.1)",
// "Using it", step 4, and "A lost second step (D47.4)").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import {
  LoginStrategyServiceAbstraction,
  LoginStrategySessionTimeoutService,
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
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { GlobalStateProvider } from "@bitwarden/common/platform/state";
import { FakeGlobalStateProvider } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
// eslint-disable-next-line no-restricted-imports
import { DialogService } from "@bitwarden/components";

import {
  KEYKEEPER_RECOVERY_KEEP_ALIVE_MS,
  KeykeeperRecoveryEmailCodeComponent,
  readEmailCode,
} from "./keykeeper-recovery-email-code.component";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

function emailStage(kind = "code", emailTo = "an**@example.test"): AuthResult {
  const result = new AuthResult();
  result.keykeeperRecovery = {
    stage: "email",
    id: RECOVERY_ID,
    token: RECOVERY_TOKEN,
    kind,
    emailTo,
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  return result;
}

function waitingStage(kind = "code"): AuthResult {
  const result = new AuthResult();
  result.keykeeperRecovery = {
    stage: "waiting",
    id: RECOVERY_ID,
    token: null,
    kind,
    startedAt: null,
    endsAt: "2026-12-25T10:42:00.000000Z",
    endsTwoStep: kind === "second-step",
  };
  return result;
}

describe("readEmailCode", () => {
  it("takes 8 digits, with spaces as typed", () => {
    expect(readEmailCode("1234 5678")).toBe("12345678");
    expect(readEmailCode(" 12345678 ")).toBe("12345678");
  });

  it.each(["", "1234567", "123456789", "1234567a"])("refuses %p", (typed) => {
    expect(readEmailCode(typed)).toBeNull();
  });
});

describe("KeykeeperRecoveryEmailCodeComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryEmailCodeComponent>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let sessionTimeout: MockProxy<LoginStrategySessionTimeoutService>;
  let loginSuccessHandlerService: MockProxy<LoginSuccessHandlerService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let router: MockProxy<Router>;
  let recovery: KeykeeperRecoveryService;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent?.trim();

  async function enter(code: string) {
    const field = byId("keykeeper-recovery-email-code-input") as HTMLInputElement;
    field.value = code;
    field.dispatchEvent(new Event("input"));
    await (fixture.componentInstance as any).submit();
    fixture.detectChanges();
  }

  async function render(kind = "code", inProgress = true) {
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    sessionTimeout = mock<LoginStrategySessionTimeoutService>();
    loginSuccessHandlerService = mock<LoginSuccessHandlerService>();
    platformUtilsService = mock<PlatformUtilsService>();
    platformUtilsService.getClientType.mockReturnValue(ClientType.Web);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    const env = mock<Environment>();
    env.getApiUrl.mockReturnValue("https://vault.example.test/api");
    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryEmailCodeComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: LoginStrategySessionTimeoutService, useValue: sessionTimeout },
        { provide: LoginSuccessHandlerService, useValue: loginSuccessHandlerService },
        { provide: DialogService, useValue: mock<DialogService>() },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: EnvironmentService, useValue: { environment$: new BehaviorSubject(env) } },
        { provide: GlobalStateProvider, useValue: new FakeGlobalStateProvider() },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    recovery = TestBed.inject(KeykeeperRecoveryService);
    if (inProgress) {
      recovery.begin("ana@example.test", kind === "code" ? "code" : "second-step");
      await recovery.record(emailStage(kind).keykeeperRecovery!);
    }
    fixture = TestBed.createComponent(KeykeeperRecoveryEmailCodeComponent);
    fixture.detectChanges();
    await settle();
  }

  /** Lets the page's start finish. Not whenStable: its timer keeps the zone busy while it's open. */
  async function settle() {
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
    fixture.detectChanges();
  }

  afterEach(() => {
    fixture?.destroy();
    jest.useRealTimers();
  });

  it("sweeps what a recovery's release gave out of storage once past its end, when it opens", async () => {
    const sweep = jest.spyOn(KeykeeperRecoveryService.prototype, "sweep");

    await render();

    expect(sweep).toHaveBeenCalled();
    sweep.mockRestore();
  });

  it("asks for the code with the masked address it went to", async () => {
    await render();

    expect(el().textContent).toContain("Enter the code we sent to your email.");
    expect(text("keykeeper-recovery-email-to")).toBe("an**@example.test");
    expect(text("keykeeper-recovery-email-code-another")).toBe("Send another code");
  });

  it("sends the code and goes on to the wait", async () => {
    await render();
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(waitingStage());

    await enter("1234 5678");

    expect(loginStrategyService.logInKeykeeperRecovery).toHaveBeenCalledWith({
      emailCode: "12345678",
    });
    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.waiting]);
    expect(recovery.inProgress()?.endsAt).toBe("2026-12-25T10:42:00.000000Z");
  });

  it("sends nothing for a code that isn't 8 digits, and says so", async () => {
    await render();

    await enter("123");

    expect(loginStrategyService.logInKeykeeperRecovery).not.toHaveBeenCalled();
    expect(text("keykeeper-recovery-email-code-error")).toBe(
      "Enter the 8-digit code from the email.",
    );
  });

  it.each([
    ["a wrong code", "That code didn't work. Check the email and try again.", 400],
    ["a used-up code", "That code can't be used anymore. Ask for another one.", 400],
    [
      "too many sends",
      "A code was sent three times already. Check your email, or start again later.",
      429,
    ],
  ])("says the server's refusal for %s", async (_, sentence, status) => {
    await render();
    loginStrategyService.logInKeykeeperRecovery.mockRejectedValue(
      new ErrorResponse({ message: sentence }, status, true),
    );

    await enter("12345678");

    expect(text("keykeeper-recovery-email-code-error")).toBe(sentence);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("sends another code", async () => {
    await render();
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(
      emailStage("code", "an**@example.test"),
    );

    await (fixture.componentInstance as any).sendAnother();
    fixture.detectChanges();

    expect(loginStrategyService.logInKeykeeperRecovery).toHaveBeenCalledWith({ emailCode: "" });
    expect(text("keykeeper-recovery-email-code-sent-again")).toBe("We sent another code.");
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("keeps the sign-in's data while the page is open and the code still works", async () => {
    jest.useFakeTimers();
    await render();

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_KEEP_ALIVE_MS * 3);

    expect(sessionTimeout.startSessionTimeout).toHaveBeenCalledTimes(3);

    // The code works for 10 minutes: no longer after that.
    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_KEEP_ALIVE_MS * 9);

    expect(sessionTimeout.startSessionTimeout).toHaveBeenCalledTimes(10);
  });

  it("goes back to sign-in after a reload, with nothing to go on with", async () => {
    await render("code", false);

    expect(router.navigate).toHaveBeenCalledWith(["/login"]);
  });

  it("picks the request up again when the extension's popup opens again", async () => {
    await render("second-step");
    // The popup closed: the page's memory went with it; the sign-in's data
    // and the request kept on this device didn't.
    fixture.destroy();
    (recovery as any).current = null;
    loginStrategyService.getEmail.mockResolvedValue("ana@example.test");
    router.navigate.mockClear();

    fixture = TestBed.createComponent(KeykeeperRecoveryEmailCodeComponent);
    fixture.detectChanges();
    await settle();

    expect(router.navigate).not.toHaveBeenCalled();
    expect(recovery.inProgress()).toMatchObject({
      email: "ana@example.test",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "second-step",
    });
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(waitingStage("second-step"));
    await enter("87654321");
    expect(loginStrategyService.logInKeykeeperRecovery).toHaveBeenCalledWith({
      emailCode: "87654321",
    });
  });

  it("goes on from a lost second step's code to its wait", async () => {
    await render("second-step");
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(waitingStage("second-step"));

    await enter("87654321");

    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.waiting]);
    expect(recovery.inProgress()).toMatchObject({ kind: "second-step", endsTwoStep: true });
  });

  it("finishes a sign-in the server lets in", async () => {
    await render("second-step");
    const signedIn = new AuthResult();
    signedIn.userId = "user-1" as UserId;
    signedIn.masterPassword = "master password";
    loginStrategyService.logInKeykeeperRecovery.mockResolvedValue(signedIn);

    await enter("87654321");

    expect(loginSuccessHandlerService.run).toHaveBeenCalledWith("user-1", "master password");
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
    expect(recovery.inProgress()).toBeNull();
  });
});
