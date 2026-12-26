// Keykeeper: tests for Settings, Security, "Getting back in"
// (DESIGN.md, "The recovery code (D47.1)", "Waits", "Strict: no way back (D54)").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { KeykeeperRecoveryPromptDialogComponent } from "@bitwarden/angular/auth/keykeeper/recovery-notices/recovery-prompt-dialog.component";
import {
  KeykeeperRecoveryStepsService,
  UserVerificationDialogComponent,
  UserVerificationDialogOptions,
} from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { VerificationType } from "@bitwarden/common/auth/enums/verification-type";
import { SecretVerificationRequest } from "@bitwarden/common/auth/models/request/secret-verification.request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { DialogService, ToastService } from "@bitwarden/components";
import { KeyService, makeRecoveryCode } from "@bitwarden/key-management";
import { KeyRotationDialogComponent } from "@bitwarden/key-management-ui";
// eslint-disable-next-line no-restricted-imports
import { SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { EmergencyAccessService } from "../../auth/emergency-access";
import { EmergencyAccessStatusType } from "../../auth/emergency-access/enums/emergency-access-status-type";
import { EmergencyAccessType } from "../../auth/emergency-access/enums/emergency-access-type";
import { GranteeEmergencyAccess } from "../../auth/emergency-access/models/emergency-access";
import { useNodeWebCrypto } from "../webcrypto.spec-util";

import { KeykeeperGettingBackInComponent } from "./getting-back-in.component";
import { KeykeeperGettingBackInService } from "./getting-back-in.service";
import {
  KeykeeperMakeRecoveryCodeDialogComponent,
  KeykeeperMakeRecoveryCodeDialogData,
} from "./make-recovery-code-dialog.component";
import { KeykeeperTurnOffRecoveryCodeDialogComponent } from "./turn-off-recovery-code-dialog.component";
import { KeykeeperTurnOnStrictDialogComponent } from "./turn-on-strict-dialog.component";

useNodeWebCrypto();

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

function translate(key: string, ...args: string[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(placeholder.content.replace("$", "")) - 1;
    text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), args[index] ?? "");
  }
  return text;
}

const USER_ID = "00000000-0000-0000-0000-000000000001" as UserId;
const EMAIL = "ana@example.test";
const MP_HASH = "verified-master-password-hash==";
const USER_KEY_BYTES = new Uint8Array(64).fill(7);
const CURRENT_USER_KEY = new SymmetricCryptoKey(USER_KEY_BYTES) as UserKey;

type RawSettings = {
  code: { createdAt: string } | null;
  waits: {
    code: { hours: number; lowered: { hours: number; takesEffect: string } | null };
    secondStep: {
      hours: number;
      lowered: { hours: number; takesEffect: string } | null;
      atLeast?: { hours: number; requiredBy: string[] } | null;
    };
  };
  strict: {
    on: boolean;
    passkeyOnly: boolean;
    turningOff: { id: string; endsAt: string; mayCancel: boolean } | null;
    passkeyOnlyTurningOff: { id: string; endsAt: string; mayCancel: boolean } | null;
    policy: "members" | "on" | "off";
    organization: string | null;
  };
  sendsEmail: boolean;
  object: string;
};

function makeSettings(overrides: Partial<RawSettings> = {}): RawSettings {
  return {
    code: { createdAt: "2026-12-22T18:00:00.000000Z" },
    waits: {
      code: { hours: 72, lowered: null },
      secondStep: { hours: 168, lowered: null },
    },
    strict: {
      on: false,
      passkeyOnly: false,
      turningOff: null,
      passkeyOnlyTurningOff: null,
      policy: "members",
      organization: null,
    },
    sendsEmail: true,
    object: "keykeeperRecovery",
    ...overrides,
  };
}

function serverError(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return new ErrorResponse(
    {
      message,
      validationErrors: { "": [message] },
      errorModel: { message, object: "error" },
      error: "",
      error_description: "",
      object: "error",
      ...extra,
    },
    status,
  );
}

describe("KeykeeperGettingBackInComponent", () => {
  let fixture: ComponentFixture<KeykeeperGettingBackInComponent>;
  let apiService: MockProxy<ApiService>;
  let keyService: MockProxy<KeyService>;
  let organizationService: MockProxy<OrganizationService>;
  let emergencyAccessService: MockProxy<EmergencyAccessService>;
  let userVerificationService: MockProxy<UserVerificationService>;
  let dialogService: MockProxy<DialogService>;
  let toastService: MockProxy<ToastService>;
  let router: MockProxy<Router>;
  let lastVerificationOptions: UserVerificationDialogOptions | null;
  let verifyOpenSpy: jest.SpyInstance;
  let keyRotationSpy: jest.SpyInstance;

  const el = () => fixture.nativeElement as HTMLElement;
  const byTestId = <T extends Element = HTMLElement>(id: string) =>
    el().querySelector<T>(`[data-testid="${id}"]`);

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  function mockMasterPasswordConfirmed(hash = MP_HASH) {
    lastVerificationOptions = null;
    verifyOpenSpy = jest
      .spyOn(UserVerificationDialogComponent, "open")
      .mockImplementation(async (_ds, options) => {
        lastVerificationOptions = options;
        userVerificationService.verifyUser.mockResolvedValue(true);
        const req = new SecretVerificationRequest();
        req.masterPasswordHash = hash;
        userVerificationService.buildRequest.mockResolvedValue(req);
        if (
          typeof options.verificationType === "object" &&
          options.verificationType.type === "custom"
        ) {
          await options.verificationType.verificationFn({
            type: VerificationType.MasterPassword,
            secret: "my-master-password",
          });
        }
        return { userAction: "confirm", verificationSuccess: true };
      });
  }

  async function mount(
    options: {
      initialSettings?: RawSettings | ErrorResponse;
      initialWaiting?: Record<string, unknown>;
      organizations?: Partial<Organization>[];
      /** What the server says of their ways back; an Error, or nothing, when it can't be asked. */
      wayBack?: unknown;
      trustedContacts?: Partial<GranteeEmergencyAccess>[];
    } = {},
  ) {
    apiService = mock<ApiService>();
    keyService = mock<KeyService>();
    keyService.userKey$.mockReturnValue(of(CURRENT_USER_KEY));
    organizationService = mock<OrganizationService>();
    organizationService.organizations$.mockReturnValue(
      of((options.organizations ?? []) as Organization[]),
    );
    emergencyAccessService = mock<EmergencyAccessService>();
    emergencyAccessService.getEmergencyAccessTrusted.mockResolvedValue(
      (options.trustedContacts ?? []) as GranteeEmergencyAccess[],
    );
    userVerificationService = mock<UserVerificationService>();
    dialogService = mock<DialogService>();
    toastService = mock<ToastService>();
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);

    mockMasterPasswordConfirmed();
    keyRotationSpy = jest
      .spyOn(KeyRotationDialogComponent, "open")
      .mockReturnValue({ closed: of(undefined) } as never);

    const initial = options.initialSettings ?? makeSettings();
    apiService.send.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path === "/keykeeper/recovery") {
        if (initial instanceof ErrorResponse) {
          throw initial;
        }
        return initial;
      }
      if (
        method === "GET" &&
        path === "/keykeeper/recovery/waiting" &&
        options.initialWaiting !== undefined
      ) {
        return options.initialWaiting;
      }
      if (method === "GET" && path === "/keykeeper/way-back" && options.wayBack !== undefined) {
        if (options.wayBack instanceof Error) {
          throw options.wayBack;
        }
        return options.wayBack;
      }
      throw new Error(`Unexpected API call: ${method} ${path}`);
    });

    await TestBed.configureTestingModule({
      imports: [KeykeeperGettingBackInComponent],
      providers: [
        KeykeeperGettingBackInService,
        KeykeeperRecoveryStepsService,
        { provide: ApiService, useValue: apiService },
        { provide: AccountService, useValue: mockAccountServiceWith(USER_ID, { email: EMAIL }) },
        { provide: KeyService, useValue: keyService },
        { provide: OrganizationService, useValue: organizationService },
        { provide: EmergencyAccessService, useValue: emergencyAccessService },
        { provide: UserVerificationService, useValue: userVerificationService },
        { provide: DialogService, useValue: dialogService },
        { provide: ToastService, useValue: toastService },
        { provide: Router, useValue: router },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-US" } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperGettingBackInComponent);
    await settle();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("shows only the server's unproven-session sentence when GET /keykeeper/recovery returns 400", async () => {
    const unprovenText =
      "Sign in with your master password or single sign-on to change how you get back in.";
    await mount({ initialSettings: serverError(unprovenText, 400) });

    expect(byTestId("getting-back-in-unproven")?.textContent?.trim()).toBe(unprovenText);
    expect(byTestId("getting-back-in-code-section")).toBeNull();
    expect(byTestId("getting-back-in-waits-section")).toBeNull();
    expect(byTestId("getting-back-in-strict-section")).toBeNull();
  });

  describe("1. The recovery code", () => {
    it("renders each recovery code state: with a code, without a code, and with Strict on", async () => {
      await mount({
        initialSettings: makeSettings({
          code: { createdAt: "2026-12-22T18:00:00.000000Z" },
        }),
      });
      expect(byTestId("getting-back-in-code-made-on")?.textContent?.trim()).toBe(
        "Your recovery code was made on December 22, 2026.",
      );
      expect(byTestId("getting-back-in-make-new-code")?.textContent?.trim()).toBe(
        "Make a new recovery code",
      );
      expect(byTestId("getting-back-in-turn-off-code")?.textContent?.trim()).toBe(
        "Turn off the recovery code",
      );

      TestBed.resetTestingModule();
      await mount({ initialSettings: makeSettings({ code: null }) });
      expect(byTestId("getting-back-in-no-code")?.textContent?.trim()).toBe(
        "You have no recovery code.",
      );
      expect(byTestId("getting-back-in-make-code")?.textContent?.trim()).toBe(
        "Make a recovery code",
      );
      expect(byTestId("getting-back-in-turn-off-code")).toBeNull();

      TestBed.resetTestingModule();
      await mount({
        initialSettings: makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: null,
            passkeyOnlyTurningOff: null,
            policy: "members",
            organization: null,
          },
        }),
      });
      expect(byTestId("getting-back-in-strict-no-code")?.textContent?.trim()).toBe(
        "With Strict, there's no recovery code.",
      );
      expect(byTestId("getting-back-in-make-code")).toBeNull();
      expect(byTestId("getting-back-in-make-new-code")).toBeNull();
    });

    it("makes a new recovery code using the current user key from KeyService, sends masterPasswordHash, proofHash, and wrap, and opens key rotation only when ticked", async () => {
      await mount({
        initialSettings: makeSettings({
          code: { createdAt: "2026-12-01T18:00:00.000000Z" },
        }),
      });

      let passedDialogData: KeykeeperMakeRecoveryCodeDialogData | null = null;
      const made = await makeRecoveryCode(CURRENT_USER_KEY.toEncoded());

      const makeDialogSpy = jest
        .spyOn(KeykeeperMakeRecoveryCodeDialogComponent, "open")
        .mockImplementation(async (_ds, data) => {
          passedDialogData = data;
          return {
            code: {
              userKey: data.userKey,
              proofHash: made.proofHash,
              wrap: made.wrap,
            },
            rotateKey: false,
          };
        });

      apiService.send.mockImplementation(async (method: string, path: string) => {
        if (method === "POST" && path === "/keykeeper/recovery/code") {
          return makeSettings({ code: { createdAt: "2026-12-22T18:00:00.000000Z" } });
        }
        throw new Error(`Unexpected ${method} ${path}`);
      });

      byTestId<HTMLButtonElement>("getting-back-in-make-new-code")!.click();
      await settle();

      expect(verifyOpenSpy).toHaveBeenCalledTimes(1);
      expect(passedDialogData).toEqual({
        email: EMAIL,
        userKey: CURRENT_USER_KEY,
        sendsEmail: true,
        replacing: true,
      });
      expect(apiService.send).toHaveBeenLastCalledWith(
        "POST",
        "/keykeeper/recovery/code",
        {
          masterPasswordHash: MP_HASH,
          recoveryCodeProofHash: made.proofHash,
          recoveryCodeWrap: made.wrap,
        },
        true,
        true,
      );
      expect(byTestId("getting-back-in-code-made-on")?.textContent?.trim()).toBe(
        "Your recovery code was made on December 22, 2026.",
      );
      expect(keyRotationSpy).not.toHaveBeenCalled();

      // Now with "Change my encryption key too" ticked: the key change makes the
      // new sheet for the new key, so nothing is saved here (one sheet, not two).
      const posts = apiService.send.mock.calls.filter(([method]) => method === "POST").length;
      makeDialogSpy.mockResolvedValueOnce({ code: null, rotateKey: true });
      byTestId<HTMLButtonElement>("getting-back-in-make-new-code")!.click();
      await settle();

      expect(keyRotationSpy).toHaveBeenCalledTimes(1);
      expect(apiService.send.mock.calls.filter(([method]) => method === "POST").length).toBe(posts);
    });

    // Review RW-R1: "Make a new recovery code" shows the new sheet ("A new
    // sheet replaces this one.") and checks two words before the POST. When
    // the POST is refused, the server keeps the old code, and the page says so.
    describe("a new code the server refused or didn't answer", () => {
      async function makeNewCodeFailing(failure: unknown) {
        await mount({
          initialSettings: makeSettings({ code: { createdAt: "2026-12-01T18:00:00.000000Z" } }),
        });
        const made = await makeRecoveryCode(CURRENT_USER_KEY.toEncoded());
        jest
          .spyOn(KeykeeperMakeRecoveryCodeDialogComponent, "open")
          .mockImplementation(async (_ds, data) => ({
            code: { userKey: data.userKey, proofHash: made.proofHash, wrap: made.wrap },
            rotateKey: false,
          }));
        apiService.send.mockImplementation(async (method: string, path: string) => {
          if (method === "POST" && path === "/keykeeper/recovery/code") {
            throw failure;
          }
          throw new Error(`Unexpected ${method} ${path}`);
        });

        byTestId<HTMLButtonElement>("getting-back-in-make-new-code")!.click();
        await settle();
        return byTestId("getting-back-in-error")?.textContent?.trim();
      }

      it("says the sheet just shown wasn't saved and the old one still works", async () => {
        const shown = await makeNewCodeFailing(
          serverError("Your session ended. Sign in again, then try again.", 400),
        );

        expect(shown).toBe(
          "Your session ended. Sign in again, then try again. " +
            "The recovery code you just wrote down wasn't saved. Your old one still works: keep it.",
        );
        expect(toastService.showToast).toHaveBeenCalledWith(
          expect.objectContaining({ variant: "error", message: shown }),
        );
        expect(byTestId("getting-back-in-code-made-on")?.textContent?.trim()).toBe(
          "Your recovery code was made on December 1, 2026.",
        );
      });

      it("says to keep both sheets when the server didn't answer", async () => {
        const shown = await makeNewCodeFailing(new TypeError("Failed to fetch"));

        expect(shown).toBe(
          "Couldn't reach the server. Check your internet connection, then try again. " +
            "The server didn't answer, so we can't tell whether the recovery code you just wrote down was saved. Keep it and your old one.",
        );
      });
    });

    it("turns off the recovery code with DELETE /keykeeper/recovery/code, updating the page and opening key rotation only when ticked", async () => {
      await mount();

      const turnOffDialogSpy = jest
        .spyOn(KeykeeperTurnOffRecoveryCodeDialogComponent, "open")
        .mockResolvedValueOnce({ confirmed: true, rotateKey: false });

      apiService.send.mockImplementation(async (method: string, path: string) => {
        if (method === "DELETE" && path === "/keykeeper/recovery/code") {
          return makeSettings({ code: null });
        }
        throw new Error(`Unexpected ${method} ${path}`);
      });

      byTestId<HTMLButtonElement>("getting-back-in-turn-off-code")!.click();
      await settle();

      expect(turnOffDialogSpy).toHaveBeenCalledTimes(1);
      expect(apiService.send).toHaveBeenLastCalledWith(
        "DELETE",
        "/keykeeper/recovery/code",
        { masterPasswordHash: MP_HASH },
        true,
        true,
      );
      expect(byTestId("getting-back-in-no-code")?.textContent?.trim()).toBe(
        "You have no recovery code.",
      );
      expect(keyRotationSpy).not.toHaveBeenCalled();

      // Remount and turn off with rotateKey: true
      TestBed.resetTestingModule();
      await mount();
      jest
        .spyOn(KeykeeperTurnOffRecoveryCodeDialogComponent, "open")
        .mockResolvedValueOnce({ confirmed: true, rotateKey: true });
      apiService.send.mockResolvedValueOnce(makeSettings({ code: null }));

      byTestId<HTMLButtonElement>("getting-back-in-turn-off-code")!.click();
      await settle();

      expect(keyRotationSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("2. The waits", () => {
    it.each([
      [
        ["Acme Dental"],
        "While Acme Dental requires two-step login of you, this is at least 7 days.",
      ],
      [
        ["Acme Dental", "Acme Labs"],
        "While Acme Dental and Acme Labs require two-step login of you, this is at least 7 days.",
      ],
    ])(
      "tells an owner of %s that a lost second step waits at least 7 days",
      async (names, says) => {
        await mount({
          initialSettings: makeSettings({
            waits: {
              code: { hours: 72, lowered: null },
              secondStep: { hours: 0, lowered: null, atLeast: { hours: 168, requiredBy: names } },
            },
          }),
        });

        expect(byTestId("getting-back-in-second-step-wait-at-least")?.textContent?.trim()).toBe(
          says,
        );
        // The wait they set stays theirs.
        expect(byTestId<HTMLSelectElement>("getting-back-in-second-step-wait")!.value).toBe("0");
      },
    );

    it("shows both waits with standard and custom hours, lowering lines, the raising/lowering rule, and the no-email state", async () => {
      await mount({
        initialSettings: makeSettings({
          waits: {
            code: {
              hours: 72,
              lowered: { hours: 0, takesEffect: "2026-12-18T18:00:00.000000Z" },
            },
            secondStep: {
              hours: 48,
              lowered: { hours: 24, takesEffect: "2026-12-24T18:00:00.000000Z" },
            },
          },
        }),
      });

      const codeSelect = byTestId<HTMLSelectElement>("getting-back-in-code-wait")!;
      expect(codeSelect.value).toBe("72");
      expect(Array.from(codeSelect.options).map((o) => o.textContent?.trim())).toEqual([
        "None",
        "1 hour",
        "24 hours",
        "3 days",
        "7 days",
        "14 days",
        "30 days",
        "90 days",
      ]);
      expect(byTestId("getting-back-in-code-wait-lowering")?.textContent?.trim()).toBe(
        "3 days, then none from December 18",
      );

      const secondStepSelect = byTestId<HTMLSelectElement>("getting-back-in-second-step-wait")!;
      expect(secondStepSelect.value).toBe("48");
      expect(Array.from(secondStepSelect.options).map((o) => o.textContent?.trim())).toContain(
        "48 hours",
      );
      expect(byTestId("getting-back-in-second-step-wait-lowering")?.textContent?.trim()).toBe(
        "48 hours, then 24 hours from December 24",
      );
      expect(byTestId("getting-back-in-waits-rule")?.textContent?.trim()).toBe(
        "Raising a wait takes effect at once. Lowering one takes effect only after the old wait has passed.",
      );
      expect(byTestId("getting-back-in-second-step-wait-at-least")).toBeNull();

      // Server without email hides lost second step wait and shows the design's line
      TestBed.resetTestingModule();
      await mount({ initialSettings: makeSettings({ sendsEmail: false }) });
      expect(byTestId("getting-back-in-code-wait")).not.toBeNull();
      expect(byTestId("getting-back-in-second-step-wait")).toBeNull();
      expect(byTestId("getting-back-in-no-email")?.textContent?.trim()).toBe(
        "This server can't send email, so these ways back aren't available here. Use your recovery code, or ask whoever runs this server to set up email.",
      );
    });

    it("saves each wait separately after master password and shows the two warnings before saving where they apply", async () => {
      await mount();

      // Choosing None (0) for recovery code wait shows the no-wait warning before saving
      apiService.send.mockImplementation(async (method: string, path: string) => {
        if (method === "PUT" && path === "/keykeeper/recovery/waits") {
          return makeSettings({
            waits: {
              code: {
                hours: 72,
                lowered: { hours: 0, takesEffect: "2026-12-25T18:00:00.000000Z" },
              },
              secondStep: { hours: 168, lowered: null },
            },
          });
        }
        throw new Error(`Unexpected ${method} ${path}`);
      });

      const codeSelect = byTestId<HTMLSelectElement>("getting-back-in-code-wait")!;
      codeSelect.value = "0";
      codeSelect.dispatchEvent(new Event("change"));
      await settle();

      expect(lastVerificationOptions?.calloutOptions).toEqual({
        text: "keykeeperGettingBackInCodeWaitNoneWarning",
        type: "warning",
      });
      expect(translate(lastVerificationOptions!.calloutOptions!.text)).toBe(
        "With no wait, someone with your recovery code and your email gets in at once, and so does anyone who can unlock one of your devices with its PIN or Windows Hello, and a fingerprint key added to a device works at once. You hear about it after.",
      );
      expect(apiService.send).toHaveBeenLastCalledWith(
        "PUT",
        "/keykeeper/recovery/waits",
        { masterPasswordHash: MP_HASH, code: 0 },
        true,
        true,
      );
      expect(byTestId("getting-back-in-code-wait-lowering")?.textContent?.trim()).toBe(
        "3 days, then none from December 25",
      );

      // Raising recovery code wait to 336 (14 days) has no warning
      apiService.send.mockResolvedValueOnce(
        makeSettings({
          waits: {
            code: { hours: 336, lowered: null },
            secondStep: { hours: 168, lowered: null },
          },
        }),
      );
      codeSelect.value = "336";
      codeSelect.dispatchEvent(new Event("change"));
      await settle();
      expect(lastVerificationOptions?.calloutOptions).toBeUndefined();
      expect(apiService.send).toHaveBeenLastCalledWith(
        "PUT",
        "/keykeeper/recovery/waits",
        { masterPasswordHash: MP_HASH, code: 336 },
        true,
        true,
      );
      expect(byTestId("getting-back-in-code-wait-lowering")).toBeNull();

      // Choosing under 7 days (72) for lost second step wait shows the <7-day warning
      apiService.send.mockResolvedValueOnce(
        makeSettings({
          waits: {
            code: { hours: 336, lowered: null },
            secondStep: {
              hours: 168,
              lowered: { hours: 72, takesEffect: "2026-12-29T18:00:00.000000Z" },
            },
          },
        }),
      );
      const secondSelect = byTestId<HTMLSelectElement>("getting-back-in-second-step-wait")!;
      secondSelect.value = "72";
      secondSelect.dispatchEvent(new Event("change"));
      await settle();

      expect(lastVerificationOptions?.calloutOptions).toEqual({
        text: "keykeeperGettingBackInSecondStepWaitShortWarning",
        type: "warning",
      });
      expect(translate(lastVerificationOptions!.calloutOptions!.text)).toBe(
        "With less than 7 days, someone with your master password and your email gets past your second step that soon.",
      );
      expect(apiService.send).toHaveBeenLastCalledWith(
        "PUT",
        "/keykeeper/recovery/waits",
        { masterPasswordHash: MP_HASH, secondStep: 72 },
        true,
        true,
      );

      // Raising lost second step wait to 720 (30 days) has no warning
      apiService.send.mockResolvedValueOnce(
        makeSettings({
          waits: {
            code: { hours: 336, lowered: null },
            secondStep: { hours: 720, lowered: null },
          },
        }),
      );
      secondSelect.value = "720";
      secondSelect.dispatchEvent(new Event("change"));
      await settle();
      expect(lastVerificationOptions?.calloutOptions).toBeUndefined();
      expect(apiService.send).toHaveBeenLastCalledWith(
        "PUT",
        "/keykeeper/recovery/waits",
        { masterPasswordHash: MP_HASH, secondStep: 720 },
        true,
        true,
      );
    });
  });

  describe("3. Strict, passkeyOnly, and organization policies", () => {
    it("shows the Strict sentence without helpers, plus legacy-contact and org-recovery lines when applicable", async () => {
      await mount({
        organizations: [{ resetPasswordEnrolled: true }],
        wayBack: { known: true, ways: ["organization", "legacyContact"], onlyOwnerOf: [] },
        trustedContacts: [
          {
            type: EmergencyAccessType.Takeover,
            status: EmergencyAccessStatusType.Confirmed,
          },
        ],
      });

      const desc = byTestId("getting-back-in-strict-desc")?.textContent?.trim();
      expect(desc).toBe(
        "With Strict, nobody can get you back in: not us, not a recovery code. If you forget your master password, your vault is gone for good.",
      );
      expect(desc).not.toMatch(/helper/i);
      expect(byTestId("getting-back-in-legacy-contact-note")?.textContent?.trim()).toBe(
        "A legacy contact you named can still take over your account after their wait.",
      );
      expect(byTestId("getting-back-in-org-recovery-note")?.textContent?.trim()).toBe(
        "Your organization can still reset your master password.",
      );
      expect(byTestId("getting-back-in-passkey-only-section")).toBeNull();
    });

    describe("what an organization can do, from the server's answer and never from being enrolled", () => {
      const HARBOR = { id: "harbor", name: "Harbor Print Co" };
      const COVERS_OTHERS =
        "You're the only owner of Harbor Print Co, and its account recovery covers everyone but you. An admin can't reset an owner's master password.";
      const CAN = "Your organization can still reset your master password.";
      const answer = (extra: object) => ({
        known: true,
        ways: [] as string[],
        strict: false,
        waitingFor: null as string | null,
        onlyOwnerOf: [] as (typeof HARBOR)[],
        none: false,
        remind: false,
        ...extra,
      });

      it.each([
        ["a business's only person", answer({ none: true, onlyOwnerOf: [HARBOR] }), COVERS_OTHERS],
        [
          "its only owner of their own, beside its MSP's people",
          answer({ ways: ["code"], onlyOwnerOf: [HARBOR] }),
          COVERS_OTHERS,
        ],
        ["an owner, once a second one is confirmed", answer({ ways: ["organization"] }), CAN],
        ["a confirmed member", answer({ ways: ["code", "organization"] }), CAN],
        [
          "the only owner of one, whom another can recover",
          answer({ ways: ["organization"], onlyOwnerOf: [HARBOR] }),
          CAN,
        ],
        [
          "someone waiting to be let in",
          answer({ waitingFor: "Harbor Print Co" }),
          "Harbor Print Co can reset your master password once it has let you in.",
        ],
        ["someone no organization can recover", answer({ none: true }), null],
        ["a session that hasn't proved whose it is", { known: false, none: false }, null],
        ["no answer", new Error("no answer"), null],
        ["an older server's answer", {}, null],
      ])("for %s", async (_who, wayBack, says) => {
        await mount({ organizations: [{ resetPasswordEnrolled: true }], wayBack });

        const note = byTestId("getting-back-in-org-recovery-note")?.textContent?.trim() ?? null;
        expect(note).toBe(says);
      });
    });

    it("turns Strict on immediately after the warning dialog and master password, and opens key rotation only when ticked", async () => {
      await mount();

      const strictDialogSpy = jest
        .spyOn(KeykeeperTurnOnStrictDialogComponent, "open")
        .mockResolvedValueOnce({ confirmed: true, rotateKey: false });

      apiService.send.mockResolvedValueOnce(
        makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: null,
            passkeyOnlyTurningOff: null,
            policy: "members",
            organization: null,
          },
        }),
      );

      const switchInput = el().querySelector<HTMLInputElement>(
        "#getting-back-in_switch_strict-input",
      )!;
      switchInput.click();
      await settle();

      expect(strictDialogSpy).toHaveBeenCalledTimes(1);
      expect(apiService.send).toHaveBeenLastCalledWith(
        "PUT",
        "/keykeeper/recovery/strict",
        { masterPasswordHash: MP_HASH, passkeyOnly: false },
        true,
        true,
      );
      expect(byTestId("getting-back-in-strict-no-code")?.textContent?.trim()).toBe(
        "With Strict, there's no recovery code.",
      );
      expect(byTestId("getting-back-in-passkey-only-section")).not.toBeNull();
      expect(keyRotationSpy).not.toHaveBeenCalled();

      // Remount and turn Strict on with rotateKey: true
      TestBed.resetTestingModule();
      await mount();
      jest
        .spyOn(KeykeeperTurnOnStrictDialogComponent, "open")
        .mockResolvedValueOnce({ confirmed: true, rotateKey: true });
      apiService.send.mockResolvedValueOnce(
        makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: null,
            passkeyOnlyTurningOff: null,
            policy: "members",
            organization: null,
          },
        }),
      );
      el().querySelector<HTMLInputElement>("#getting-back-in_switch_strict-input")!.click();
      await settle();
      expect(keyRotationSpy).toHaveBeenCalledTimes(1);
    });

    it("starts turning Strict off with the 7-day notice and cancels without asking for the master password", async () => {
      await mount({
        initialSettings: makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: null,
            passkeyOnlyTurningOff: null,
            policy: "members",
            organization: null,
          },
        }),
      });

      apiService.send.mockResolvedValueOnce(
        makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: {
              id: "strict-off-req-1",
              endsAt: "2026-12-29T18:41:00.000000Z",
              mayCancel: true,
            },
            passkeyOnlyTurningOff: null,
            policy: "members",
            organization: null,
          },
        }),
      );

      el().querySelector<HTMLInputElement>("#getting-back-in_switch_strict-input")!.click();
      await settle();

      expect(lastVerificationOptions?.bodyText).toBe("keykeeperGettingBackInStrictTurnOffBody");
      expect(translate(lastVerificationOptions!.bodyText!)).toBe(
        "Turning Strict off takes 7 days, and every device and your email are told first.",
      );
      expect(apiService.send).toHaveBeenLastCalledWith(
        "POST",
        "/keykeeper/recovery/strict/off",
        { masterPasswordHash: MP_HASH, passkeyOnly: false },
        true,
        true,
      );
      expect(byTestId("getting-back-in-strict-turning-off")?.textContent).toContain(
        "Strict turns off on December 29 at",
      );

      // Cancel requires no master password
      verifyOpenSpy.mockClear();
      apiService.send
        .mockResolvedValueOnce({
          canceled: true,
          id: "strict-off-req-1",
          kind: "strict-off",
          device: "Web vault in Firefox",
          afterRelease: false,
          object: "keykeeperRecoveryCanceled",
        })
        .mockResolvedValueOnce(
          makeSettings({
            code: null,
            strict: {
              on: true,
              passkeyOnly: false,
              turningOff: null,
              passkeyOnlyTurningOff: null,
              policy: "members",
              organization: null,
            },
          }),
        );

      byTestId<HTMLButtonElement>("getting-back-in-cancel-strict-off")!.click();
      await settle();

      expect(verifyOpenSpy).not.toHaveBeenCalled();
      expect(apiService.send).toHaveBeenCalledWith(
        "POST",
        "/keykeeper/recovery/requests/strict-off-req-1/cancel",
        null,
        true,
        true,
      );
      expect(byTestId("getting-back-in-strict-turning-off")).toBeNull();
    });

    it("ticks and unticks 'Only a passkey or security key' with its two WebAuthn PUT requests, and shows the server's sentence when no key exists", async () => {
      const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
      const credentialsGet = jest.fn(async () => ({
        id: "cred-passkey-1",
        rawId: bytes,
        type: "public-key",
        getClientExtensionResults: () => ({}),
        response: {
          authenticatorData: bytes,
          clientDataJSON: bytes,
          signature: bytes,
        },
      }));
      Object.defineProperty(navigator, "credentials", {
        value: { get: credentialsGet },
        configurable: true,
      });

      await mount({
        initialSettings: makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: null,
            passkeyOnlyTurningOff: null,
            policy: "members",
            organization: null,
          },
        }),
      });

      expect(byTestId("getting-back-in-passkey-only-hint")?.textContent?.trim()).toBe(
        "Add a second passkey or security key, in case you lose one. With this on, nothing else gets you past this step.",
      );

      // Refusal without a key
      const noKeySentence = "Add a passkey or security key first, in Settings, Two-step login.";
      apiService.send.mockRejectedValueOnce(serverError(noKeySentence, 400));

      const checkbox = byTestId<HTMLInputElement>("getting-back-in-passkey-only")!;
      checkbox.click();
      await settle();

      expect(byTestId("getting-back-in-error")?.textContent?.trim()).toBe(noKeySentence);
      expect(checkbox.checked).toBe(false);

      // Now succeed via 400 "Two factor required" -> WebAuthn assertion -> second PUT
      apiService.send
        .mockRejectedValueOnce(
          new ErrorResponse(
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
            },
            400,
          ),
        )
        .mockResolvedValueOnce(
          makeSettings({
            code: null,
            strict: {
              on: true,
              passkeyOnly: true,
              turningOff: null,
              passkeyOnlyTurningOff: null,
              policy: "members",
              organization: null,
            },
          }),
        );

      checkbox.click();
      await settle();

      const putCalls = apiService.send.mock.calls.filter(
        ([m, p]) => m === "PUT" && p === "/keykeeper/recovery/strict",
      );
      expect(putCalls).toHaveLength(3);
      expect(putCalls[1][2]).toEqual({
        masterPasswordHash: MP_HASH,
        passkeyOnly: true,
      });
      expect(credentialsGet).toHaveBeenCalledTimes(1);
      expect(putCalls[2][2]).toEqual({
        masterPasswordHash: MP_HASH,
        passkeyOnly: true,
        twoFactorToken: expect.stringContaining('"id":"cred-passkey-1"'),
      });
      expect(checkbox.checked).toBe(true);

      // Unticking takes 7 days via POST /keykeeper/recovery/strict/off with passkeyOnly: true
      apiService.send.mockResolvedValueOnce(
        makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: true,
            turningOff: null,
            passkeyOnlyTurningOff: {
              id: "pk-off-req-1",
              endsAt: "2026-12-29T18:41:00.000000Z",
              mayCancel: true,
            },
            policy: "members",
            organization: null,
          },
        }),
      );

      checkbox.click();
      await settle();

      expect(apiService.send).toHaveBeenLastCalledWith(
        "POST",
        "/keykeeper/recovery/strict/off",
        { masterPasswordHash: MP_HASH, passkeyOnly: true },
        true,
        true,
      );
      expect(checkbox.checked).toBe(true);
      expect(byTestId("getting-back-in-passkey-only-turning-off")?.textContent).toContain(
        "Only a passkey or security key turns off on December 29 at",
      );
      expect(byTestId("getting-back-in-cancel-passkey-only-off")).not.toBeNull();
    });

    it("disables the Strict switch under an organization policy ('on' and 'off') and omits Cancel when mayCancel is false", async () => {
      await mount({
        initialSettings: makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: null,
            passkeyOnlyTurningOff: null,
            policy: "on",
            organization: "Acme Dental",
          },
        }),
      });

      expect(fixture.componentInstance["strictControl"].disabled).toBe(true);
      expect(byTestId("getting-back-in-strict-policy")?.textContent?.trim()).toBe(
        "Acme Dental's policy keeps Strict on.",
      );

      TestBed.resetTestingModule();
      await mount({
        initialSettings: makeSettings({
          code: null,
          strict: {
            on: true,
            passkeyOnly: false,
            turningOff: {
              id: "policy-off-1",
              endsAt: "2026-12-29T18:41:00.000000Z",
              mayCancel: false,
            },
            passkeyOnlyTurningOff: null,
            policy: "off",
            organization: "Acme Dental",
          },
        }),
      });

      expect(fixture.componentInstance["strictControl"].disabled).toBe(true);
      expect(byTestId("getting-back-in-strict-policy")?.textContent?.trim()).toBe(
        "Acme Dental's policy turns Strict off.",
      );
      expect(byTestId("getting-back-in-strict-turning-off")?.textContent).toContain(
        "Strict turns off on December 29 at",
      );
      expect(byTestId("getting-back-in-cancel-strict-off")).toBeNull();
      expect(byTestId("getting-back-in-strict-cannot-cancel")?.textContent?.trim()).toBe(
        "Your organization's policy started this, so it can't be canceled.",
      );
    });
  });

  describe("4. Session ended (401)", () => {
    it("shows the session-ended sentence and leaves everything else unchanged", async () => {
      await mount();

      const sessionEnded = "Your session has ended, so nothing was saved. Sign in again.";
      jest
        .spyOn(KeykeeperTurnOffRecoveryCodeDialogComponent, "open")
        .mockResolvedValueOnce({ confirmed: true, rotateKey: true });
      apiService.send.mockRejectedValueOnce(serverError(sessionEnded, 401));

      byTestId<HTMLButtonElement>("getting-back-in-turn-off-code")!.click();
      await settle();

      expect(byTestId("getting-back-in-error")?.textContent?.trim()).toBe(sessionEnded);
      expect(byTestId("getting-back-in-code-made-on")?.textContent?.trim()).toBe(
        "Your recovery code was made on December 22, 2026.",
      );
      expect(keyRotationSpy).not.toHaveBeenCalled();
    });
  });

  describe("5. Waiting now and Ended in the last 7 days", () => {
    it("renders Waiting now with Cancel (or policy sentence when mayCancel is false) and Ended in the last 7 days, and cancels a waiting request", async () => {
      let currentWaiting: Record<string, unknown> = {
        data: [
          {
            id: "wait-code-1",
            kind: "code",
            stage: "waiting",
            device: "Web vault in Firefox",
            ipAddress: "203.0.113.7",
            location: "Berlin, Germany",
            thisDevice: false,
            endsAt: "2026-12-25T18:42:00.000000Z",
            endsTwoStep: true,
            mayCancel: true,
          },
          {
            id: "wait-policy-1",
            kind: "strict-off",
            stage: "waiting",
            device: null,
            thisDevice: false,
            endsAt: "2026-12-29T18:41:00.000000Z",
            organization: "Acme Dental",
            mayCancel: false,
          },
        ],
        recent: [
          {
            id: "rec-1",
            kind: "code",
            what: "canceled",
            at: "2026-12-21T09:00:00.000000Z",
            device: "An app on Android",
            canceledBy: { by: "device", device: "Web vault in Firefox" },
          },
          {
            id: "rec-2",
            kind: "delete",
            what: "not-deleted",
            at: "2026-12-21T11:00:00.000000Z",
            device: null,
          },
        ],
        locationSource: { name: "IP Geolocation by DB-IP", url: "https://db-ip.com" },
      };

      await mount({ initialWaiting: currentWaiting });

      const waitingItems = el().querySelectorAll('[data-testid="getting-back-in-waiting-item"]');
      expect(waitingItems).toHaveLength(2);
      expect(waitingItems[0].textContent).toContain(
        "Someone is getting back into your account with your recovery code.",
      );
      expect(waitingItems[0].textContent).toContain("Berlin, Germany");
      expect(waitingItems[0].textContent).toContain("203.0.113.7");
      expect(waitingItems[0].textContent).toContain("When it ends, two-step login is turned off.");
      expect(
        waitingItems[0].querySelector('[data-testid="getting-back-in-waiting-cancel"]'),
      ).not.toBeNull();

      expect(waitingItems[1].textContent).toContain(
        "Your organization's policy started this, so it can't be canceled.",
      );
      expect(
        waitingItems[1].querySelector('[data-testid="getting-back-in-waiting-cancel"]'),
      ).toBeNull();

      const recentItems = el().querySelectorAll('[data-testid="getting-back-in-recent-item"]');
      expect(recentItems).toHaveLength(2);
      expect(recentItems[0].textContent?.trim()).toBe(
        "Your account wasn't deleted, because you're an organization's only owner.",
      );
      expect(recentItems[1].textContent?.trim()).toBe(
        "A request to get into your account from An app on Android was canceled by Web vault in Firefox.",
      );

      // Cancel wait-code-1 with afterRelease: true and user confirming key rotation
      const promptSpy = jest.spyOn(KeykeeperRecoveryPromptDialogComponent, "open").mockReturnValue({
        closed: of({ outcome: "canceled", fixAction: null, rotateKey: true }),
      } as never);

      currentWaiting = {
        ...currentWaiting,
        data: [(currentWaiting.data as unknown[])[1]],
      };
      apiService.send.mockImplementation(async (method: string, path: string) => {
        if (method === "POST" && path === "/keykeeper/recovery/requests/wait-code-1/cancel") {
          return {
            canceled: true,
            id: "wait-code-1",
            kind: "code",
            device: "Web vault in Firefox",
            afterRelease: true,
          };
        }
        if (method === "GET" && path === "/keykeeper/recovery") {
          return makeSettings();
        }
        if (method === "GET" && path === "/keykeeper/recovery/waiting") {
          return currentWaiting;
        }
        throw new Error(`Unexpected API call: ${method} ${path}`);
      });

      waitingItems[0]
        .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-waiting-cancel"]')!
        .click();
      await settle();

      expect(apiService.send).toHaveBeenCalledWith(
        "POST",
        "/keykeeper/recovery/requests/wait-code-1/cancel",
        null,
        true,
        true,
      );
      expect(promptSpy).toHaveBeenCalledTimes(1);
      expect(keyRotationSpy).toHaveBeenCalledTimes(1);
      expect(el().querySelectorAll('[data-testid="getting-back-in-waiting-item"]')).toHaveLength(1);
    });

    // A recovery another device finished: "This wasn't me" answers it from
    // here, with the sign-in history beside it (DESIGN.md, "Sign-in history
    // and 'This wasn't me'").
    describe("a recovery another device finished", () => {
      const finished = {
        id: "rec-finished",
        kind: "code",
        what: "finished",
        at: "2026-12-21T11:00:00.000000Z",
        device: "CLI on Linux",
        thisDevice: false,
      };

      async function mountWithFinished() {
        await mount({ initialWaiting: { data: [], recent: [finished] } });
        const item = el().querySelector('[data-testid="getting-back-in-recent-item"]')!;
        return {
          action: item.querySelector<HTMLButtonElement>(
            '[data-testid="getting-back-in-recent-action"]',
          )!,
          history: item.querySelector<HTMLButtonElement>(
            '[data-testid="getting-back-in-recent-history"]',
          )!,
        };
      }

      it("offers This wasn't me with the sign-in history beside it", async () => {
        const { action, history } = await mountWithFinished();

        expect(action.textContent?.trim()).toBe("This wasn't me");
        expect(history.textContent?.trim()).toBe("Sign-in history");
      });

      it("asks, then signs that device out and says what the email link's page says", async () => {
        const { action } = await mountWithFinished();
        dialogService.openSimpleDialog.mockResolvedValue(true);
        apiService.send.mockImplementation(async (method: string, path: string) => {
          if (method === "POST" && path === "/keykeeper/recovered/rec-finished/not-me") {
            return { signedOut: "CLI on Linux", mustChangePassword: true, newPasswordSet: true };
          }
          if (method === "GET" && path === "/keykeeper/recovery/waiting") {
            return { data: [], recent: [] };
          }
          throw new Error(`Unexpected API call: ${method} ${path}`);
        });

        action.click();
        await settle();

        expect(dialogService.openSimpleDialog).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            content: "Sign out CLI on Linux and change your master password?",
          }),
        );
        expect(apiService.send).toHaveBeenCalledWith(
          "POST",
          "/keykeeper/recovered/rec-finished/not-me",
          null,
          true,
          true,
        );
        expect(dialogService.openSimpleDialog).toHaveBeenLastCalledWith(
          expect.objectContaining({
            content:
              "CLI on Linux was signed out. It set a new master password, which you don't know. Set your own from PassBundle's app on a phone or computer of yours that still unlocks: it won't ask for the one that device set. Once you're back in, change your encryption key in Settings, Security, Keys.",
          }),
        );
        // What ended is asked again.
        expect(apiService.send).toHaveBeenLastCalledWith(
          "GET",
          "/keykeeper/recovery/waiting",
          null,
          true,
          true,
        );
      });

      it("opens the sign-in history from the link beside it", async () => {
        const { history } = await mountWithFinished();

        history.click();
        await settle();

        expect(dialogService.openSimpleDialog).not.toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(["/settings/security/sign-in-history"]);
      });
    });

    // Review RW-R9: a code request canceled after release offers "Make a new
    // recovery code" with "Change my encryption key" ticked. The key change
    // makes the one new sheet, so no code is made first.
    describe("after canceling a code request", () => {
      async function cancelWith(result: { fixAction: "make-code"; rotateKey: boolean }) {
        const waiting = {
          data: [
            {
              id: "wait-code-1",
              kind: "code",
              stage: "released",
              device: "Web vault in Firefox",
              thisDevice: false,
              endsAt: "2026-12-25T18:42:00.000000Z",
              endsTwoStep: false,
              mayCancel: true,
            },
          ],
          recent: [],
        };
        await mount({ initialWaiting: waiting });
        jest.spyOn(KeykeeperRecoveryPromptDialogComponent, "open").mockReturnValue({
          closed: of({ outcome: "canceled", ...result }),
        } as never);
        const makeDialogSpy = jest
          .spyOn(KeykeeperMakeRecoveryCodeDialogComponent, "open")
          .mockResolvedValue(null);
        apiService.send.mockImplementation(async (method: string, path: string) => {
          if (method === "POST" && path === "/keykeeper/recovery/requests/wait-code-1/cancel") {
            return {
              canceled: true,
              id: "wait-code-1",
              kind: "code",
              device: "Web vault in Firefox",
              afterRelease: true,
            };
          }
          if (method === "GET" && path === "/keykeeper/recovery") {
            return makeSettings();
          }
          if (method === "GET" && path === "/keykeeper/recovery/waiting") {
            return { data: [], recent: [] };
          }
          throw new Error(`Unexpected API call: ${method} ${path}`);
        });
        verifyOpenSpy.mockClear();

        byTestId<HTMLButtonElement>("getting-back-in-waiting-cancel")!.click();
        await settle();
        return makeDialogSpy;
      }

      it("with the key change ticked, opens only the key change, which makes the one sheet", async () => {
        const makeDialogSpy = await cancelWith({ fixAction: "make-code", rotateKey: true });

        expect(keyRotationSpy).toHaveBeenCalledTimes(1);
        expect(makeDialogSpy).not.toHaveBeenCalled();
        expect(verifyOpenSpy).not.toHaveBeenCalled();
      });

      it("without it, makes a new code", async () => {
        const makeDialogSpy = await cancelWith({ fixAction: "make-code", rotateKey: false });

        expect(verifyOpenSpy).toHaveBeenCalledTimes(1);
        expect(makeDialogSpy).toHaveBeenCalledTimes(1);
        expect(keyRotationSpy).not.toHaveBeenCalled();
      });
    });
  });
});
