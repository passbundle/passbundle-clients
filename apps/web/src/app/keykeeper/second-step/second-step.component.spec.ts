// Keykeeper: tests for the web vault's `/keykeeper/second-step` page
// (DESIGN.md, "Two-step login at sign-up (D47.2)").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom, of, Subject } from "rxjs";

import { KEYKEEPER_SECOND_STEP_SKIPPED_AT } from "@bitwarden/admin-console/common";
import {
  KeykeeperSecondStepSkipChoice,
  KeykeeperSecondStepSkipDialogComponent,
  KeykeeperSecondStepSkipDialogData,
} from "@bitwarden/angular/auth/keykeeper/second-step-skip/second-step-skip-dialog.component";
import { UserVerificationDialogComponent } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { VerificationType } from "@bitwarden/common/auth/enums/verification-type";
import { SecretVerificationRequest } from "@bitwarden/common/auth/models/request/secret-verification.request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogConfig, DialogService, ToastService } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import { KeykeeperSecondStepHandoffService } from "./second-step-handoff.service";
import { KeykeeperSecondStepComponent } from "./second-step.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

const USER_ID = "00000000-0000-0000-0000-000000000001" as UserId;
const EMAIL = "ana@example.test";
const SERVER_HASH = "handed-server-hash";

function makeChallengeOptions() {
  return {
    challenge: "dGVzdC1jaGFsbGVuZ2U",
    excludeCredentials: [] as { id: string; type: string }[],
    pubKeyCredParams: [{ alg: -7, type: "public-key" }],
    rp: { id: "vault.example.test", name: "PassBundle" },
    user: { id: "dXNlci1hbmE", name: EMAIL, displayName: EMAIL },
  };
}

function makeAttestationCredential(): PublicKeyCredential {
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  return {
    id: "cred-1",
    rawId: bytes,
    type: "public-key",
    getClientExtensionResults: () => ({}),
    response: {
      attestationObject: bytes,
      clientDataJSON: bytes,
      getTransports: () => ["internal"],
    },
  } as unknown as PublicKeyCredential;
}

function makeAssertionCredential(): PublicKeyCredential {
  const bytes = new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]).buffer;
  return {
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
}

describe("KeykeeperSecondStepComponent (web vault)", () => {
  let fixture: ComponentFixture<KeykeeperSecondStepComponent>;
  let apiService: MockProxy<ApiService>;
  let router: MockProxy<Router>;
  let dialogService: MockProxy<DialogService>;
  let userVerificationService: MockProxy<UserVerificationService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let toastService: MockProxy<ToastService>;
  let handoff: KeykeeperSecondStepHandoffService;
  let stateProvider: FakeStateProvider;
  let credentialsCreate: jest.Mock;
  let credentialsGet: jest.Mock;
  let lastSkipDialogBody: string | null;
  let skipDialogClosed$: Subject<KeykeeperSecondStepSkipChoice | string | undefined>;

  const el = () => fixture.nativeElement as HTMLElement;

  function setWebAuthnSupported(supported: boolean) {
    if (supported) {
      (globalThis as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = class {};
      credentialsCreate = jest.fn(async () => makeAttestationCredential());
      credentialsGet = jest.fn(async () => makeAssertionCredential());
      Object.defineProperty(navigator, "credentials", {
        value: { create: credentialsCreate, get: credentialsGet },
        configurable: true,
      });
    } else {
      delete (globalThis as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    }
  }

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  async function mount(
    options: {
      webAuthn?: boolean;
      handed?: { masterPasswordHash: string | null; strict: boolean } | null;
      alreadyEnabled?: boolean;
      serverConfig?: { sendsEmail?: boolean; newDeviceCheck?: boolean } | null;
    } = {},
  ) {
    setWebAuthnSupported(options.webAuthn ?? true);
    (window as unknown as { QRious?: unknown }).QRious = class {};

    apiService = mock<ApiService>();
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    dialogService = mock<DialogService>();
    userVerificationService = mock<UserVerificationService>();
    platformUtilsService = mock<PlatformUtilsService>();
    toastService = mock<ToastService>();

    lastSkipDialogBody = null;
    skipDialogClosed$ = new Subject<KeykeeperSecondStepSkipChoice | string | undefined>();
    dialogService.open.mockImplementation((component: unknown, config?: unknown) => {
      if (component === KeykeeperSecondStepSkipDialogComponent) {
        const typedConfig = config as DialogConfig<KeykeeperSecondStepSkipDialogData>;
        lastSkipDialogBody = typedConfig.data?.body ?? null;
        return { closed: skipDialogClosed$.asObservable() } as never;
      }
      return { closed: of(undefined) } as never;
    });

    apiService.send.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path === "/two-factor") {
        return {
          data: options.alreadyEnabled ? [{ type: 0, enabled: true }] : [],
        };
      }
      if (method === "GET" && path === "/config") {
        if (options.serverConfig === null) {
          throw new Error("no config");
        }
        return {
          keykeeper: options.serverConfig ?? { sendsEmail: true, newDeviceCheck: true },
        };
      }
      if (method === "POST" && path === "/two-factor/get-authenticator") {
        return {
          authenticator: { enabled: false, key: "JBSWY3DPEHPK3PXP" },
          userVerificationToken: "auth-uv-token",
        };
      }
      if (method === "PUT" && path === "/two-factor/authenticator") {
        return {
          authenticator: { enabled: true, key: "JBSWY3DPEHPK3PXP" },
          keykeeperRecoveryCode: "RECOVER-AUTH-1234",
        };
      }
      if (method === "POST" && path === "/two-factor/get-webauthn") {
        return {
          webAuthn: { enabled: false, keys: [] },
          userVerificationToken: "webauthn-uv-token",
        };
      }
      if (method === "POST" && path === "/two-factor/get-webauthn-challenge") {
        return { options: makeChallengeOptions() };
      }
      if (method === "PUT" && path === "/two-factor/webauthn") {
        return {
          webAuthn: { enabled: true, keys: [{ id: 1, name: "Security key" }] },
          keykeeperRecoveryCode: "RECOVER-PASSKEY-5678",
        };
      }
      throw new Error(`Unexpected API call: ${method} ${path}`);
    });

    const accounts = mockAccountServiceWith(USER_ID, { email: EMAIL });
    stateProvider = new FakeStateProvider(accounts);

    await TestBed.configureTestingModule({
      imports: [KeykeeperSecondStepComponent],
      providers: [
        KeykeeperSecondStepHandoffService,
        { provide: ApiService, useValue: apiService },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        { provide: Router, useValue: router },
        { provide: DialogService, useValue: dialogService },
        { provide: UserVerificationService, useValue: userVerificationService },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: ToastService, useValue: toastService },
        { provide: I18nService, useValue: { t: translate } },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: of({
              getWebVaultUrl: () => "https://vault.example.test",
            } as unknown as Environment),
          },
        },
      ],
    }).compileComponents();

    handoff = TestBed.inject(KeykeeperSecondStepHandoffService);
    const initialHandoff =
      options.handed === undefined
        ? { masterPasswordHash: SERVER_HASH, strict: false }
        : options.handed;
    if (initialHandoff != null) {
      handoff.set({ userId: USER_ID, ...initialHandoff });
    }

    fixture = TestBed.createComponent(KeykeeperSecondStepComponent);
    await settle();
  }

  afterEach(() => {
    delete (globalThis as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    delete (window as unknown as { QRious?: unknown }).QRious;
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("sets up a passkey or security key with the master password hash, shows the recovery code with 'I saved it', and clears the holder when done", async () => {
    await mount({ webAuthn: true, handed: { masterPasswordHash: SERVER_HASH, strict: false } });

    expect(el().querySelector('[data-testid="second-step-title"]')?.textContent?.trim()).toBe(
      "Add a second step",
    );
    expect(el().querySelector('[data-testid="second-step-subtitle"]')?.textContent?.trim()).toBe(
      "Then a stolen master password isn't enough to sign in.",
    );
    expect(el().querySelector('[data-testid="second-step-webauthn"]')).not.toBeNull();
    expect(handoff.get()?.masterPasswordHash).toBe(SERVER_HASH);

    el().querySelector<HTMLButtonElement>('[data-testid="second-step-webauthn-submit"]')!.click();
    await settle();

    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/two-factor/get-webauthn",
      { masterPasswordHash: SERVER_HASH },
      true,
      true,
    );
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/two-factor/get-webauthn-challenge",
      { userVerificationToken: "webauthn-uv-token" },
      true,
      true,
    );
    expect(credentialsCreate).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith(
      "PUT",
      "/two-factor/webauthn",
      expect.objectContaining({
        id: 1,
        name: "Security key",
        userVerificationToken: "webauthn-uv-token",
        deviceResponse: expect.objectContaining({ id: "cred-1", type: "public-key" }),
      }),
      true,
      true,
    );

    expect(
      el().querySelector('[data-testid="second-step-recovery-code"]')?.textContent?.trim(),
    ).toBe("RECOVER-PASSKEY-5678");
    // Without Strict, the passkey-only tick is not offered.
    expect(el().querySelector('[data-testid="second-step-passkey-only"]')).toBeNull();

    const savedButton = el().querySelector<HTMLButtonElement>('[data-testid="second-step-saved"]')!;
    expect(savedButton.textContent?.trim()).toBe("I saved it");
    savedButton.click();
    await settle();

    expect(handoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it("sets up an authenticator app with the master password hash, shows the M4 line under the key, and shows the recovery code with 'I saved it'", async () => {
    await mount({ webAuthn: false, handed: { masterPasswordHash: SERVER_HASH, strict: true } });

    expect(el().querySelector('[data-testid="second-step-authenticator"]')).not.toBeNull();
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/two-factor/get-authenticator",
      { masterPasswordHash: SERVER_HASH },
      true,
      true,
    );
    expect(
      el().querySelector('[data-testid="second-step-authenticator-key"]')?.textContent?.trim(),
    ).toBe("JBSWY3DPEHPK3PXP");
    expect(
      el().querySelector('[data-testid="second-step-authenticator-m4"]')?.textContent?.trim(),
    ).toBe(
      "Use an authenticator app that keeps its codes on your phone. One that copies them to your email account, or lets you get them back by text message, hands them to anyone who gets into your email or takes over your phone number.",
    );

    const codeInput = el().querySelector<HTMLInputElement>(
      '[data-testid="second-step-authenticator-code"]',
    )!;
    codeInput.value = "123 456";
    codeInput.dispatchEvent(new Event("input"));
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="second-step-authenticator-submit"]')!
      .click();
    await settle();

    expect(apiService.send).toHaveBeenCalledWith(
      "PUT",
      "/two-factor/authenticator",
      {
        key: "JBSWY3DPEHPK3PXP",
        token: "123456",
        userVerificationToken: "auth-uv-token",
      },
      true,
      true,
    );

    expect(
      el().querySelector('[data-testid="second-step-recovery-code"]')?.textContent?.trim(),
    ).toBe("RECOVER-AUTH-1234");
    // Even with Strict chosen, the passkey-only tick is NOT offered after an authenticator app.
    expect(el().querySelector('[data-testid="second-step-passkey-only"]')).toBeNull();

    const savedButton = el().querySelector<HTMLButtonElement>('[data-testid="second-step-saved"]')!;
    expect(savedButton.textContent?.trim()).toBe("I saved it");
    savedButton.click();
    await settle();

    expect(handoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it("shows Skip as a plain link on every setup screen (passkey, authenticator, and master-password prompt)", async () => {
    jest
      .spyOn(UserVerificationDialogComponent, "open")
      .mockResolvedValue({ userAction: "cancel", verificationSuccess: false });

    await mount({ webAuthn: false, handed: null });
    expect(el().querySelector('[data-testid="second-step-verify"]')).not.toBeNull();
    expect(el().querySelector('[data-testid="second-step-skip"]')?.textContent?.trim()).toBe(
      "Skip",
    );

    TestBed.resetTestingModule();
    await mount({ webAuthn: true, handed: { masterPasswordHash: SERVER_HASH, strict: false } });
    expect(el().querySelector('[data-testid="second-step-webauthn"]')).not.toBeNull();
    expect(el().querySelector('[data-testid="second-step-skip"]')?.textContent?.trim()).toBe(
      "Skip",
    );

    el().querySelector<HTMLButtonElement>('[data-testid="second-step-use-authenticator"]')!.click();
    await settle();
    expect(el().querySelector('[data-testid="second-step-authenticator"]')).not.toBeNull();
    expect(el().querySelector('[data-testid="second-step-skip"]')?.textContent?.trim()).toBe(
      "Skip",
    );
  });

  it("asks for the master password via UserVerificationDialogComponent when opened without the in-memory holder, and goes straight to /vault when a method is already enabled", async () => {
    await mount({ alreadyEnabled: true, handed: null });
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);

    TestBed.resetTestingModule();
    const openSpy = jest
      .spyOn(UserVerificationDialogComponent, "open")
      .mockImplementation(async (_dialogService, data) => {
        userVerificationService.verifyUser.mockResolvedValue(true);
        const req = new SecretVerificationRequest();
        req.masterPasswordHash = "verified-from-dialog-hash";
        userVerificationService.buildRequest.mockResolvedValue(req);
        if (typeof data.verificationType === "object" && data.verificationType.type === "custom") {
          await data.verificationType.verificationFn({
            type: VerificationType.MasterPassword,
            secret: "typed-password",
          });
        }
        return { userAction: "confirm", verificationSuccess: true };
      });

    await mount({ webAuthn: false, handed: null });
    expect(openSpy).toHaveBeenCalled();
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/two-factor/get-authenticator",
      { masterPasswordHash: "verified-from-dialog-hash" },
      true,
      true,
    );
    expect(el().querySelector('[data-testid="second-step-authenticator"]')).not.toBeNull();
  });

  it.each([
    [
      "both email and new-device check on",
      { sendsEmail: true, newDeviceCheck: true },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email. If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "new-device check off",
      { sendsEmail: true, newDeviceCheck: false },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "without email and check on",
      { sendsEmail: false, newDeviceCheck: true },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device: at once if none of your devices can approve it, or after 24 hours if you don't answer. Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "without email and check off",
      { sendsEmail: false, newDeviceCheck: false },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "with Strict chosen (second sentence omitted)",
      { sendsEmail: true, newDeviceCheck: true },
      true,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email. You can add a second step any time in Settings.",
    ],
    [
      "without email and with Strict chosen (second sentence omitted)",
      { sendsEmail: false, newDeviceCheck: true },
      true,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device: at once if none of your devices can approve it, or after 24 hours if you don't answer. You can add a second step any time in Settings.",
    ],
  ])(
    "asks before skipping with the server's text (%s) and never names helpers",
    async (_, serverConfig, strict, expectedBody) => {
      await mount({
        webAuthn: true,
        handed: { masterPasswordHash: SERVER_HASH, strict },
        serverConfig,
      });

      el().querySelector<HTMLButtonElement>('[data-testid="second-step-skip"]')!.click();
      await settle();

      expect(lastSkipDialogBody).toBe(expectedBody);
      expect(lastSkipDialogBody).not.toMatch(/helper/i);

      // Set it up returns to the step without navigating or remembering a skip;
      // asking again reuses the cached GET /config answer.
      skipDialogClosed$.next(KeykeeperSecondStepSkipChoice.SetItUp);
      await settle();
      expect(router.navigate).not.toHaveBeenCalled();
      const skippedState = stateProvider.singleUser.getFake(
        USER_ID,
        KEYKEEPER_SECOND_STEP_SKIPPED_AT,
      );
      expect(skippedState.nextMock).not.toHaveBeenCalled();

      el().querySelector<HTMLButtonElement>('[data-testid="second-step-skip"]')!.click();
      await settle();
      const configCalls = apiService.send.mock.calls.filter(([, path]) => path === "/config");
      expect(configCalls).toHaveLength(1);
      expect(configCalls[0]).toEqual(["GET", "/config", null, false, true]);

      // Skip for now remembers the skip with the time, clears the holder, and goes to /vault.
      const before = Date.now();
      skipDialogClosed$.next(KeykeeperSecondStepSkipChoice.SkipForNow);
      await settle();
      const after = Date.now();

      const savedTime = await firstValueFrom(
        stateProvider.getUser(USER_ID, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
      );
      expect(typeof savedTime).toBe("number");
      expect(savedTime!).toBeGreaterThanOrEqual(before);
      expect(savedTime!).toBeLessThanOrEqual(after);
      expect(handoff.get()).toBeNull();
      expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
    },
  );

  it("with Strict and a passkey set up, offers 'Only a passkey or security key', sends passkeyOnly: true then the assertion, and clears the holder on finish", async () => {
    await mount({ webAuthn: true, handed: { masterPasswordHash: SERVER_HASH, strict: true } });

    const baseSend = apiService.send.getMockImplementation()!;
    let strictCalls = 0;
    apiService.send.mockImplementation(async (method: string, path: string, body: unknown) => {
      if (method === "PUT" && path === "/keykeeper/recovery/strict") {
        strictCalls++;
        if (strictCalls === 1) {
          throw new ErrorResponse(
            {
              message: "Two factor required.",
              error: "invalid_grant",
              error_description: "Two factor required.",
              TwoFactorProviders: ["7"],
              TwoFactorProviders2: {
                "7": {
                  challenge: "c3RyaWN0LWNoYWxsZW5nZQ",
                  allowCredentials: [{ id: "Y3JlZC0x", type: "public-key" }],
                },
              },
              MasterPasswordPolicy: null,
            },
            400,
          );
        }
        return { strict: { on: true, passkeyOnly: true }, code: null, turningOff: null };
      }
      return baseSend(method as never, path, body, USER_ID, true);
    });

    el().querySelector<HTMLButtonElement>('[data-testid="second-step-webauthn-submit"]')!.click();
    await settle();

    const checkbox = el().querySelector<HTMLInputElement>(
      '[data-testid="second-step-passkey-only"]',
    );
    expect(checkbox).not.toBeNull();
    expect(
      el().querySelector('[data-testid="second-step-passkey-only-section"]')?.textContent,
    ).toContain("Only a passkey or security key");
    expect(
      el().querySelector('[data-testid="second-step-passkey-only-hint"]')?.textContent?.trim(),
    ).toBe(
      "Add a second passkey or security key, in case you lose one. With this on, nothing else gets you past this step.",
    );

    checkbox!.click();
    await settle();

    const strictPutCalls = apiService.send.mock.calls.filter(
      ([method, path]) => method === "PUT" && path === "/keykeeper/recovery/strict",
    );
    expect(strictPutCalls).toHaveLength(2);
    expect(strictPutCalls[0][2]).toEqual({
      masterPasswordHash: SERVER_HASH,
      passkeyOnly: true,
    });
    expect(credentialsGet).toHaveBeenCalledTimes(1);
    const secondBody = strictPutCalls[1][2] as {
      masterPasswordHash: string;
      passkeyOnly: boolean;
      twoFactorToken: string;
    };
    expect(secondBody.masterPasswordHash).toBe(SERVER_HASH);
    expect(secondBody.passkeyOnly).toBe(true);
    const parsedAssertion = JSON.parse(secondBody.twoFactorToken);
    expect(parsedAssertion).toEqual(
      expect.objectContaining({
        id: "cred-1",
        type: "public-key",
        response: expect.objectContaining({
          authenticatorData: expect.any(String),
          clientDataJson: expect.any(String),
          signature: expect.any(String),
        }),
      }),
    );

    // Two-step recovery code is gone once passkeyOnly is on; finishing clears the holder.
    expect(el().querySelector('[data-testid="second-step-recovery-code"]')).toBeNull();
    el().querySelector<HTMLButtonElement>('[data-testid="second-step-saved"]')!.click();
    await settle();

    expect(handoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it("shows the server's refusal verbatim when ticking 'Only a passkey or security key' is refused", async () => {
    await mount({ webAuthn: true, handed: { masterPasswordHash: SERVER_HASH, strict: true } });

    const baseSend = apiService.send.getMockImplementation()!;
    apiService.send.mockImplementation(async (method: string, path: string, body: unknown) => {
      if (method === "PUT" && path === "/keykeeper/recovery/strict") {
        throw new ErrorResponse(
          {
            message: "Acme Corp's policy keeps Strict off.",
            validationErrors: { "": ["Acme Corp's policy keeps Strict off."] },
            errorModel: { message: "Acme Corp's policy keeps Strict off.", object: "error" },
            error: "",
            error_description: "",
            object: "error",
          },
          400,
        );
      }
      return baseSend(method as never, path, body, USER_ID, true);
    });

    el().querySelector<HTMLButtonElement>('[data-testid="second-step-webauthn-submit"]')!.click();
    await settle();

    const checkbox = el().querySelector<HTMLInputElement>(
      '[data-testid="second-step-passkey-only"]',
    )!;
    checkbox.click();
    await settle();

    expect(el().querySelector('[data-testid="second-step-error"]')?.textContent?.trim()).toBe(
      "Acme Corp's policy keeps Strict off.",
    );
    expect(checkbox.checked).toBe(false);
  });
});
