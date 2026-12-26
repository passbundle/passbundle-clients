// Keykeeper: the waiting page (DESIGN.md, "The recovery code (D47.1)",
// "Using it", step 5, and "A lost second step (D47.4)").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom } from "rxjs";

import {
  LoginStrategyServiceAbstraction,
  LoginSuccessHandlerService,
  PasswordLoginCredentials,
} from "@bitwarden/auth/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AuthResult } from "@bitwarden/common/auth/models/domain/auth-result";
import { ClientType } from "@bitwarden/common/enums";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { GlobalStateProvider } from "@bitwarden/common/platform/state";
import { FakeGlobalStateProvider } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
// eslint-disable-next-line no-restricted-imports
import { DialogService } from "@bitwarden/components";

import {
  KEYKEEPER_RECOVERY_POLL_MS,
  KeykeeperRecoveryWaitingComponent,
} from "./keykeeper-recovery-waiting.component";
import {
  KEYKEEPER_RECOVERY_REQUESTS,
  KEYKEEPER_RECOVERY_ROUTES,
  KeykeeperRecoveryService,
  keykeeperRecoveryWhen,
} from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

const EMAIL = "ana@example.test";
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const ENDS_AT = "2026-12-25T10:42:00.000000Z";
const CANCELED = "This was canceled from one of your devices or your email.";

function status(stage: string, message: string | null = null, serverDate?: string) {
  return {
    id: RECOVERY_ID,
    kind: "code",
    stage,
    startedAt: "2026-12-22T10:42:00.000000Z",
    endsAt: ENDS_AT,
    message,
    serverDate: serverDate ?? new Date(Date.now()).toISOString(),
    object: "keykeeperRecoveryStatus",
  };
}

describe("KeykeeperRecoveryWaitingComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryWaitingComponent>;
  let api: MockProxy<ApiService>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let loginSuccessHandlerService: MockProxy<LoginSuccessHandlerService>;
  let router: MockProxy<Router>;
  let state: FakeGlobalStateProvider;
  let recovery: KeykeeperRecoveryService;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent?.trim();
  const statusCalls = () =>
    api.send.mock.calls.filter(([, path]) => String(path).endsWith("/status")).length;

  async function settle() {
    await jest.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  }

  async function render(kind: "code" | "second-step" = "code", endsAt = ENDS_AT) {
    api = mock<ApiService>();
    api.send.mockResolvedValue(status("waiting"));
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    loginSuccessHandlerService = mock<LoginSuccessHandlerService>();
    const platformUtilsService = mock<PlatformUtilsService>();
    platformUtilsService.getClientType.mockReturnValue(ClientType.Web);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    state = new FakeGlobalStateProvider();
    const env = mock<Environment>();
    env.getApiUrl.mockReturnValue("https://vault.example.test/api");

    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryWaitingComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: ApiService, useValue: api },
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: LoginSuccessHandlerService, useValue: loginSuccessHandlerService },
        { provide: DialogService, useValue: mock<DialogService>() },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: EnvironmentService, useValue: { environment$: new BehaviorSubject(env) } },
        { provide: GlobalStateProvider, useValue: state },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    recovery = TestBed.inject(KeykeeperRecoveryService);
    recovery.begin(EMAIL, kind);
    await recovery.record({
      stage: "email",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind,
      emailTo: "an**@example.test",
      expiresAt: null,
    });
    await recovery.record({
      stage: "waiting",
      id: RECOVERY_ID,
      token: null,
      kind,
      startedAt: "2026-12-22T10:42:00.000000Z",
      endsAt,
      endsTwoStep: kind === "second-step",
    });
    fixture = TestBed.createComponent(KeykeeperRecoveryWaitingComponent);
    fixture.detectChanges();
    await settle();
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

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

  it("says when the vault opens on this device, in the person's locale and time zone", async () => {
    await render();

    const when = keykeeperRecoveryWhen(ENDS_AT, "en-US")!;
    expect(text("keykeeper-recovery-opens")).toBe(
      `Your vault opens on this device on ${when.date} at ${when.time}. We've told your email and your devices; if this wasn't you, any of them can cancel it.`,
    );
    expect(text("keykeeper-recovery-opens")).not.toMatch(/:\d\d:\d\d/);
    expect(byId("keykeeper-recovery-ends-two-step")).toBeNull();
    expect(byId("keykeeper-recovery-continue")).toBeNull();
  });

  it("says two-step login is turned off when it opens, where it is", async () => {
    await render("second-step");

    expect(text("keykeeper-recovery-ends-two-step")).toBe(
      "When it opens, two-step login is turned off. Set it up again after.",
    );
  });

  it("stops saying so once an admin's reset has taken that out of it", async () => {
    await render("second-step");
    expect(byId("keykeeper-recovery-ends-two-step")).not.toBeNull();
    const before = api.send.getMockImplementation()!;
    api.send.mockImplementation(async (...args) => ({
      ...((await before(...args)) as object),
      endsTwoStep: false,
    }));

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS);
    fixture.detectChanges();

    expect(byId("keykeeper-recovery-ends-two-step")).toBeNull();
    expect(byId("keykeeper-recovery-opens")).not.toBeNull();
  });

  it("asks how the request stands when it opens and every minute", async () => {
    await render();
    expect(statusCalls()).toBe(1);
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      `/keykeeper/recovery/requests/${RECOVERY_ID}/status`,
      { token: RECOVERY_TOKEN },
      false,
      true,
    );

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS * 2);

    expect(statusCalls()).toBe(3);
  });

  it("says a cancel in the server's words, forgets the request, and offers Start again", async () => {
    await render();
    expect(await firstValueFrom(recovery.kept$(EMAIL))).not.toBeNull();
    api.send.mockResolvedValue(status("canceled", CANCELED));

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS);
    fixture.detectChanges();

    expect(text("keykeeper-recovery-ended")).toBe(CANCELED);
    expect(await firstValueFrom(state.get(KEYKEEPER_RECOVERY_REQUESTS).state$)).toEqual({});
    expect(recovery.inProgress()).toBeNull();

    // It stops asking.
    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS * 3);
    expect(statusCalls()).toBe(2);

    (byId("keykeeper-recovery-start-again") as HTMLButtonElement).click();
    await settle();
    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.forgot], {
      queryParams: { email: EMAIL },
    });
  });

  it("says an ended request in the server's words when it's gone", async () => {
    await render();
    api.send.mockRejectedValue(
      new ErrorResponse({ message: "This request has ended. Start again." }, 404),
    );

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS);
    fixture.detectChanges();

    expect(text("keykeeper-recovery-ended")).toBe("This request has ended. Start again.");
  });

  it("keeps asking through a moment offline", async () => {
    await render();
    api.send.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS * 2);
    fixture.detectChanges();

    expect(byId("keykeeper-recovery-ended")).toBeNull();
    expect(byId("keykeeper-recovery-opens")).not.toBeNull();
  });

  it("says the wait is over once endsAt has passed, by the server's clock, with Continue", async () => {
    await render();
    // The server's clock is a minute past the end; this device's is behind.
    api.send.mockResolvedValue(status("waiting", null, "2026-12-25T10:43:00.000000Z"));

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS);
    fixture.detectChanges();

    expect(text("keykeeper-recovery-wait-over")).toBe("Your wait is over.");
    expect(byId("keykeeper-recovery-continue")).not.toBeNull();
  });

  it("takes the end the server says, which moves only for time the server was down", async () => {
    await render();
    // The server's end is now, by its clock: earlier than the one this page kept.
    const now = new Date(Date.now()).toISOString();
    api.send.mockResolvedValue({ ...status("waiting", null, now), endsAt: now });

    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS);
    fixture.detectChanges();

    expect(text("keykeeper-recovery-wait-over")).toBe("Your wait is over.");
  });

  it("goes on to the words again for the recovery code's Continue, and stops asking", async () => {
    await render("code", "2026-12-21T10:42:00.000000Z");
    const asked = statusCalls();

    (byId("keykeeper-recovery-continue") as HTMLButtonElement).click();
    await settle();

    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.finish]);
    expect(loginStrategyService.logIn).not.toHaveBeenCalled();
    // The request stays kept for the page that finishes it.
    expect(recovery.inProgress()?.id).toBe(RECOVERY_ID);
    await jest.advanceTimersByTimeAsync(KEYKEEPER_RECOVERY_POLL_MS * 2);
    expect(statusCalls()).toBe(asked);
  });

  describe("a lost second step's end", () => {
    async function signIn(password: string) {
      (byId("keykeeper-recovery-continue") as HTMLButtonElement).click();
      await settle();
      const field = byId("keykeeper-recovery-master-password") as HTMLInputElement;
      field.value = password;
      field.dispatchEvent(new Event("input"));
      await (fixture.componentInstance as any).signIn();
      await settle();
    }

    it("asks for the master password again and signs in with the request's id and token", async () => {
      await render("second-step", "2026-12-21T10:42:00.000000Z");
      const signedIn = new AuthResult();
      signedIn.userId = "user-1" as UserId;
      signedIn.masterPassword = "correct horse";
      loginStrategyService.logIn.mockResolvedValue(signedIn);

      await signIn("correct horse");

      const credentials = loginStrategyService.logIn.mock.calls[0][0] as PasswordLoginCredentials;
      expect(credentials).toBeInstanceOf(PasswordLoginCredentials);
      expect(credentials.email).toBe(EMAIL);
      expect(credentials.masterPassword).toBe("correct horse");
      expect(credentials.keykeeperRecovery).toEqual({ id: RECOVERY_ID, token: RECOVERY_TOKEN });
      expect(loginSuccessHandlerService.run).toHaveBeenCalledWith("user-1", "correct horse");
      expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
      // Finished: forgotten.
      expect(await firstValueFrom(state.get(KEYKEEPER_RECOVERY_REQUESTS).state$)).toEqual({});
    });

    it("goes back to waiting when the server says it isn't time yet", async () => {
      await render("second-step", "2026-12-21T10:42:00.000000Z");
      const waiting = new AuthResult();
      waiting.keykeeperRecovery = {
        stage: "waiting",
        id: RECOVERY_ID,
        token: null,
        kind: "second-step",
        startedAt: null,
        endsAt: "2026-12-29T10:42:00.000000Z",
        endsTwoStep: true,
      };
      loginStrategyService.logIn.mockResolvedValue(waiting);

      await signIn("correct horse");

      expect(byId("keykeeper-recovery-opens")).not.toBeNull();
      expect(loginSuccessHandlerService.run).not.toHaveBeenCalled();
    });

    it("says the server's refusal", async () => {
      await render("second-step", "2026-12-21T10:42:00.000000Z");
      loginStrategyService.logIn.mockRejectedValue(
        new ErrorResponse(
          { message: "This was canceled from one of your devices or your email." },
          400,
          true,
        ),
      );

      await signIn("correct horse");

      expect(text("keykeeper-recovery-waiting-error")).toBe(CANCELED);
    });
  });

  it("goes back to sign-in with no request to show", async () => {
    api = mock<ApiService>();
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryWaitingComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: ApiService, useValue: api },
        { provide: LoginStrategyServiceAbstraction, useValue: mock() },
        { provide: LoginSuccessHandlerService, useValue: mock() },
        { provide: DialogService, useValue: mock() },
        { provide: PlatformUtilsService, useValue: mock() },
        { provide: EnvironmentService, useValue: mock() },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperRecoveryWaitingComponent);
    fixture.detectChanges();
    await jest.advanceTimersByTimeAsync(0);

    expect(router.navigate).toHaveBeenCalledWith(["/login"]);
    expect(api.send).not.toHaveBeenCalled();
  });
});
