import { TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  formatRecoveryCodeDate,
  formatTurningOffSentence,
  formatWaitDuration,
  formatWaitLowering,
  KeykeeperGettingBackInService,
  KeykeeperRecoverySettings,
  keykeeperSettingsErrorMessage,
  parseRecoverySettings,
} from "./getting-back-in.service";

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

function makeServerSettings(
  overrides: Record<string, unknown> = {},
): KeykeeperRecoverySettings & { object: string } {
  return {
    code: { createdAt: "2026-12-22T10:00:00.000000Z" },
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

describe("KeykeeperGettingBackInService", () => {
  let apiService: MockProxy<ApiService>;
  let service: KeykeeperGettingBackInService;

  beforeEach(() => {
    apiService = mock<ApiService>();
    TestBed.configureTestingModule({
      providers: [KeykeeperGettingBackInService, { provide: ApiService, useValue: apiService }],
    });
    service = TestBed.inject(KeykeeperGettingBackInService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [undefined, undefined],
    [null, undefined],
    [{ hours: 168 }, undefined],
    [{ hours: 168, requiredBy: [] }, undefined],
    [
      { hours: 168, requiredBy: ["Acme Dental"] },
      { hours: 168, requiredBy: ["Acme Dental"] },
    ],
  ])("reads the least wait for a lost second step from %p", (atLeast, read) => {
    const settings = parseRecoverySettings({
      waits: { secondStep: { hours: 72, lowered: null, atLeast } },
    });

    expect(settings.waits.secondStep.atLeast).toEqual(read);
    expect(settings.waits.secondStep.hours).toBe(72);
  });

  it("reads GET /keykeeper/recovery and normalizes the Settings object", async () => {
    apiService.send.mockResolvedValue(
      makeServerSettings({
        waits: {
          code: {
            hours: 72,
            lowered: { hours: 0, takesEffect: "2026-12-25T10:00:00.000000Z" },
          },
          secondStep: { hours: 168, lowered: null },
        },
      }),
    );

    const settings = await service.getSettings();

    expect(apiService.send).toHaveBeenCalledWith("GET", "/keykeeper/recovery", null, true, true);
    expect(settings.code).toEqual({ createdAt: "2026-12-22T10:00:00.000000Z" });
    expect(settings.waits.code).toEqual({
      hours: 72,
      lowered: { hours: 0, takesEffect: "2026-12-25T10:00:00.000000Z" },
    });
  });

  it("sends PUT /keykeeper/recovery/waits with only the changed wait setting and masterPasswordHash", async () => {
    apiService.send.mockResolvedValue(makeServerSettings());

    await service.saveCodeWait("mp-hash-1", 0);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "PUT",
      "/keykeeper/recovery/waits",
      { masterPasswordHash: "mp-hash-1", code: 0 },
      true,
      true,
    );

    await service.saveSecondStepWait("mp-hash-2", 336);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "PUT",
      "/keykeeper/recovery/waits",
      { masterPasswordHash: "mp-hash-2", secondStep: 336 },
      true,
      true,
    );
  });

  it("sends POST and DELETE /keykeeper/recovery/code with masterPasswordHash", async () => {
    apiService.send.mockResolvedValue(makeServerSettings());

    await service.saveRecoveryCode("mp-hash", "proof-hash==", "2.iv==|ct==|mac==");
    expect(apiService.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/recovery/code",
      {
        masterPasswordHash: "mp-hash",
        recoveryCodeProofHash: "proof-hash==",
        recoveryCodeWrap: "2.iv==|ct==|mac==",
      },
      true,
      true,
    );

    apiService.send.mockResolvedValue(makeServerSettings({ code: null }));
    const afterDelete = await service.turnOffRecoveryCode("mp-hash");
    expect(apiService.send).toHaveBeenLastCalledWith(
      "DELETE",
      "/keykeeper/recovery/code",
      { masterPasswordHash: "mp-hash" },
      true,
      true,
    );
    expect(afterDelete.code).toBeNull();
  });

  it("sends PUT /keykeeper/recovery/strict for Strict and performs the two-request WebAuthn flow for passkeyOnly", async () => {
    apiService.send.mockResolvedValueOnce(
      makeServerSettings({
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

    const strictOn = await service.turnOnStrict("mp-hash");
    expect(strictOn.strict.on).toBe(true);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "PUT",
      "/keykeeper/recovery/strict",
      { masterPasswordHash: "mp-hash", passkeyOnly: false },
      true,
      true,
    );

    const bytes = new Uint8Array([5, 6, 7, 8]).buffer;
    const credentialsGet = jest.fn(async () => ({
      id: "cred-99",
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
                challenge: "Y2hhbGxlbmdl",
                allowCredentials: [{ id: "Y3JlZC05OQ", type: "public-key" }],
              },
            },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(
        makeServerSettings({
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

    const passkeyOn = await service.turnOnPasskeyOnly("mp-hash-pk", "No key returned.");
    expect(passkeyOn.strict.passkeyOnly).toBe(true);
    expect(credentialsGet).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenNthCalledWith(
      2,
      "PUT",
      "/keykeeper/recovery/strict",
      { masterPasswordHash: "mp-hash-pk", passkeyOnly: true },
      true,
      true,
    );
    expect(apiService.send).toHaveBeenNthCalledWith(
      3,
      "PUT",
      "/keykeeper/recovery/strict",
      {
        masterPasswordHash: "mp-hash-pk",
        passkeyOnly: true,
        twoFactorToken: expect.stringContaining('"id":"cred-99"'),
      },
      true,
      true,
    );
  });

  it("sends POST /keykeeper/recovery/strict/off and cancels a request then reloads settings", async () => {
    apiService.send.mockResolvedValueOnce(makeServerSettings());
    await service.turnOffStrict("mp-hash", false);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/recovery/strict/off",
      { masterPasswordHash: "mp-hash", passkeyOnly: false },
      true,
      true,
    );

    apiService.send.mockResolvedValueOnce(makeServerSettings());
    await service.turnOffStrict("mp-hash", true);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/recovery/strict/off",
      { masterPasswordHash: "mp-hash", passkeyOnly: true },
      true,
      true,
    );

    apiService.send
      .mockResolvedValueOnce({
        canceled: true,
        id: "req-42",
        kind: "strict-off",
        device: "Web vault in Firefox",
        afterRelease: false,
        object: "keykeeperRecoveryCanceled",
      })
      .mockResolvedValueOnce(makeServerSettings());

    await service.cancelRequest("req-42");
    expect(apiService.send).toHaveBeenNthCalledWith(
      3,
      "POST",
      "/keykeeper/recovery/requests/req-42/cancel",
      null,
      true,
      true,
    );
    expect(apiService.send).toHaveBeenNthCalledWith(
      4,
      "GET",
      "/keykeeper/recovery",
      null,
      true,
      true,
    );
  });

  describe("formatting helpers", () => {
    it("formats recovery code creation dates, wait durations, lowerings, turning-off lines, and error messages", () => {
      expect(formatRecoveryCodeDate("2026-12-22T10:00:00.000000Z", "en-US", "UTC")).toBe(
        "December 22, 2026",
      );
      expect(formatWaitDuration(0, translate, false)).toBe("None");
      expect(formatWaitDuration(0, translate, true)).toBe("none");
      expect(formatWaitDuration(72, translate)).toBe("3 days");
      expect(formatWaitDuration(48, translate)).toBe("48 hours");

      expect(
        formatWaitLowering(
          {
            hours: 72,
            lowered: { hours: 0, takesEffect: "2026-12-18T10:00:00.000000Z" },
          },
          translate,
          "en-US",
          "UTC",
        ),
      ).toBe("3 days, then none from December 18");

      const turningOffText = formatTurningOffSentence(
        "strict",
        { id: "r1", endsAt: "2026-12-29T10:41:00.000000Z", mayCancel: true },
        translate,
        "en-GB",
        "UTC",
      );
      expect(turningOffText).toBe("Strict turns off on 29 December at 10:41.");

      expect(
        keykeeperSettingsErrorMessage(
          new ErrorResponse(
            { message: "Your session has ended, so nothing was saved. Sign in again." },
            401,
          ),
        ),
      ).toBe("Your session has ended, so nothing was saved. Sign in again.");

      expect(parseRecoverySettings(null).strict.policy).toBe("members");
    });
  });

  it("reads GET /keykeeper/recovery/waiting and cancels a waiting request via POST /keykeeper/recovery/requests/<id>/cancel", async () => {
    apiService.send.mockResolvedValueOnce({
      data: [
        {
          id: "wait-1",
          kind: "code",
          stage: "waiting",
          device: "Web vault in Firefox",
          thisDevice: false,
          endsAt: "2026-12-25T10:42:00.000000Z",
          mayCancel: true,
        },
      ],
      recent: [
        {
          id: "rec-1",
          kind: "code",
          what: "canceled",
          at: "2026-12-21T09:00:00.000000Z",
          device: "An app on Android",
          canceledBy: { by: "email", device: null },
        },
      ],
      notice: null,
      locationSource: null,
    });

    const waiting = await service.getWaiting();
    expect(apiService.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/recovery/waiting",
      null,
      true,
      true,
    );
    expect(waiting.data).toHaveLength(1);
    expect(waiting.recent).toHaveLength(1);

    apiService.send.mockResolvedValueOnce({
      canceled: true,
      id: "wait-1",
      kind: "code",
      device: "Web vault in Firefox",
      afterRelease: true,
    });
    const canceled = await service.cancelWaitingRequest("wait-1");
    expect(apiService.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/recovery/requests/wait-1/cancel",
      null,
      true,
      true,
    );
    expect(canceled.afterRelease).toBe(true);
  });
});
