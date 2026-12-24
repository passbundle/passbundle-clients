import { TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { KeykeeperLocationSource } from "@bitwarden/common/auth/keykeeper/new-device-check";
import { KeykeeperWaitingRecoveryRequest } from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  KeykeeperRecoveryPromptDialogComponent,
  KeykeeperRecoveryPromptDialogData,
  KeykeeperRecoveryPromptDialogResult,
} from "./recovery-prompt-dialog.component";

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

function translate(key: string, ...args: string[]): string {
  if (key === "keykeeperApproveSignInDevice") {
    return "Device";
  }
  if (key === "keykeeperApproveSignInWhere") {
    return "Location";
  }
  if (key === "keykeeperApproveSignInAddress") {
    return "IP address";
  }
  if (key === "keykeeperApproveSignInUnknownLocation") {
    return "Unknown location";
  }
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

const DB_IP: KeykeeperLocationSource = {
  name: "IP Geolocation by DB-IP",
  url: "https://db-ip.com",
};

(global as unknown as { IntersectionObserver?: unknown }).IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function makeRequest(
  overrides: Partial<KeykeeperWaitingRecoveryRequest> = {},
): KeykeeperWaitingRecoveryRequest {
  return {
    id: "req-1",
    kind: "code",
    stage: "waiting",
    device: "Web vault in Firefox",
    deviceType: 10,
    deviceIdentifier: null,
    thisDevice: false,
    ipAddress: "203.0.113.7",
    location: "Berlin, Germany",
    startedAt: "2026-12-22T10:42:00.000000Z",
    endsAt: "2026-12-25T18:42:00.000000Z",
    approved: false,
    endsTwoStep: false,
    organization: null,
    mayCancel: true,
    ...overrides,
  };
}

describe("KeykeeperRecoveryPromptDialogComponent", () => {
  let apiService: MockProxy<ApiService>;
  let toastService: MockProxy<ToastService>;
  let closeMock: jest.Mock<void, [KeykeeperRecoveryPromptDialogResult | undefined]>;

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  async function render(data: KeykeeperRecoveryPromptDialogData) {
    apiService = mock<ApiService>();
    toastService = mock<ToastService>();
    closeMock = jest.fn();

    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryPromptDialogComponent],
      providers: [
        { provide: DIALOG_DATA, useValue: data },
        { provide: DialogRef, useValue: { close: closeMock } },
        { provide: ApiService, useValue: apiService },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-US" } },
        { provide: ToastService, useValue: toastService },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(KeykeeperRecoveryPromptDialogComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const byTestId = <T extends Element = HTMLElement>(id: string) =>
      el.querySelector<T>(`[data-testid="${id}"]`);
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    };
    return { fixture, el, byTestId, settle };
  }

  it("shows the device, location with IP and credit, when it opens, endsTwoStep, and It's me", async () => {
    const { byTestId } = await render({
      request: makeRequest({ kind: "second-step", endsTwoStep: true }),
      source: DB_IP,
    });

    expect(byTestId("keykeeper-recovery-prompt-title")?.textContent?.trim()).toBe(
      "Someone is getting back into your account",
    );
    expect(byTestId("keykeeper-recovery-prompt-lead")?.textContent?.trim()).toBe(
      "Someone is getting back into your account after losing their second step.",
    );
    expect(byTestId("keykeeper-recovery-prompt-device")?.textContent?.trim()).toBe(
      "Web vault in Firefox",
    );
    expect(
      byTestId("keykeeper-recovery-prompt-where")?.textContent?.replace(/\s+/g, " ").trim(),
    ).toBe("Berlin, Germany (203.0.113.7)");
    expect(
      byTestId("keykeeper-recovery-prompt-location-credit")
        ?.querySelector("a")
        ?.getAttribute("href"),
    ).toBe("https://db-ip.com");
    expect(byTestId("keykeeper-recovery-prompt-when")?.textContent?.trim()).toContain(
      "It opens on December 25 at",
    );
    expect(byTestId("keykeeper-recovery-prompt-ends-two-step")?.textContent?.trim()).toBe(
      "When it ends, two-step login is turned off.",
    );
    expect(byTestId("keykeeper-recovery-prompt-cancel")?.textContent?.trim()).toBe("Cancel it");

    byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-its-me")!.click();
    expect(closeMock).toHaveBeenCalledWith({ outcome: "its-me" });
  });

  it("shows released text, delete with Keep my account, and a policy's request without Cancel", async () => {
    const released = await render({
      request: makeRequest({ kind: "code", stage: "released", device: null }),
      source: null,
    });
    expect(released.byTestId("keykeeper-recovery-prompt-device")?.textContent?.trim()).toBe(
      "An unknown device",
    );
    expect(released.byTestId("keykeeper-recovery-prompt-when")?.textContent?.trim()).toBe(
      "It was opened on this device's request; finishing is still possible until you cancel.",
    );

    TestBed.resetTestingModule();
    const del = await render({
      request: makeRequest({
        kind: "delete",
        device: null,
        endsAt: "2026-12-22T18:41:00.000000Z",
      }),
      source: null,
    });
    expect(del.byTestId("keykeeper-recovery-prompt-lead")?.textContent?.trim()).toContain(
      "Your account will be deleted on December 22 at",
    );
    expect(del.byTestId("keykeeper-recovery-prompt-cancel")?.textContent?.trim()).toBe(
      "Keep my account",
    );

    TestBed.resetTestingModule();
    const policy = await render({
      request: makeRequest({
        kind: "strict-off",
        device: null,
        ipAddress: null,
        location: null,
        mayCancel: false,
        organization: "Acme Dental",
        endsAt: "2026-12-29T18:41:00.000000Z",
      }),
      source: null,
    });
    expect(policy.byTestId("keykeeper-recovery-prompt-policy")?.textContent?.trim()).toBe(
      "Your organization's policy started this, so it can't be canceled.",
    );
    expect(policy.byTestId("keykeeper-recovery-prompt-cancel")).toBeNull();
    expect(policy.byTestId("keykeeper-recovery-prompt-its-me")).toBeNull();
    policy.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-close")!.click();
    expect(closeMock).toHaveBeenCalledWith({ outcome: "dismissed" });
  });

  it("cancels a recovery code request and offers Make a new recovery code, with key change ticked after release", async () => {
    const { byTestId, settle } = await render({
      request: makeRequest({ id: "req-code-1", kind: "code" }),
      source: null,
    });
    apiService.send.mockResolvedValueOnce({
      canceled: true,
      id: "req-code-1",
      kind: "code",
      device: "Web vault in Firefox",
      afterRelease: true,
      object: "keykeeperRecoveryCanceled",
    });

    byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await settle();

    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/requests/req-code-1/cancel",
      null,
      true,
      true,
    );
    expect(byTestId("keykeeper-recovery-after-cancel-fix")?.textContent?.trim()).toBe(
      "Someone has your recovery code. Make a new one.",
    );
    expect(byTestId("keykeeper-recovery-after-release-text")?.textContent?.trim()).toBe(
      "It was canceled after that device received your vault's key. Change your encryption key to lock it out.",
    );
    const checkbox = byTestId<HTMLInputElement>("keykeeper-recovery-rotate-key")!;
    expect(checkbox.checked).toBe(true);

    byTestId<HTMLButtonElement>("keykeeper-recovery-after-cancel-action")!.click();
    await settle();

    expect(closeMock).toHaveBeenCalledWith({
      outcome: "canceled",
      fixAction: "make-code",
      rotateKey: true,
    });
  });

  it("cancels second-step, pin-reset (signing out directly when deviceIdentifier is given, or linking to history), and delete (nothing more)", async () => {
    // 1. Lost second step
    const secondStep = await render({
      request: makeRequest({ id: "req-2fa", kind: "second-step" }),
      source: null,
    });
    apiService.send.mockResolvedValueOnce({
      canceled: true,
      id: "req-2fa",
      kind: "second-step",
      device: "Web vault in Firefox",
      afterRelease: false,
    });
    secondStep.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await secondStep.settle();
    expect(secondStep.byTestId("keykeeper-recovery-after-cancel-fix")?.textContent?.trim()).toBe(
      "Someone knows your master password. Change it.",
    );
    secondStep.byTestId<HTMLButtonElement>("keykeeper-recovery-after-cancel-action")!.click();
    await secondStep.settle();
    expect(closeMock).toHaveBeenCalledWith({
      outcome: "canceled",
      fixAction: "change-password",
      rotateKey: false,
    });

    // 2. Pin-reset with deviceIdentifier: signs out directly
    TestBed.resetTestingModule();
    const pinWithId = await render({
      request: makeRequest({
        id: "req-pin-1",
        kind: "pin-reset",
        device: "An app on Android",
        deviceIdentifier: "android-42",
      }),
      source: null,
    });
    apiService.send
      .mockResolvedValueOnce({
        canceled: true,
        id: "req-pin-1",
        kind: "pin-reset",
        device: "An app on Android",
        afterRelease: false,
      })
      .mockResolvedValueOnce({});

    pinWithId.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await pinWithId.settle();
    expect(pinWithId.byTestId("keykeeper-recovery-after-cancel-fix")?.textContent?.trim()).toBe(
      "Someone has An app on Android unlocked. Sign it out.",
    );
    expect(pinWithId.byTestId("keykeeper-recovery-after-cancel-action")?.textContent?.trim()).toBe(
      "Sign out An app on Android",
    );
    pinWithId.byTestId<HTMLButtonElement>("keykeeper-recovery-after-cancel-action")!.click();
    await pinWithId.settle();

    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/sign-ins/android-42/sign-out",
      null,
      true,
      true,
    );
    expect(closeMock).toHaveBeenCalledWith({
      outcome: "canceled",
      fixAction: "signed-out-here",
      rotateKey: false,
    });

    // 3. Pin-reset without deviceIdentifier: returns sign-out-device to navigate to history
    TestBed.resetTestingModule();
    const pinNoId = await render({
      request: makeRequest({
        id: "req-pin-2",
        kind: "pin-reset",
        device: "An app on Android",
        deviceIdentifier: null,
      }),
      source: null,
    });
    apiService.send.mockResolvedValueOnce({
      canceled: true,
      id: "req-pin-2",
      kind: "pin-reset",
      device: "An app on Android",
      afterRelease: false,
    });
    pinNoId.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await pinNoId.settle();
    pinNoId.byTestId<HTMLButtonElement>("keykeeper-recovery-after-cancel-action")!.click();
    await pinNoId.settle();
    expect(closeMock).toHaveBeenCalledWith({
      outcome: "canceled",
      fixAction: "sign-out-device",
      rotateKey: false,
    });

    // 4. Delete: says to fix the email, with nothing to press but Close
    TestBed.resetTestingModule();
    const del = await render({
      request: makeRequest({ id: "req-del", kind: "delete", device: null }),
      source: null,
    });
    apiService.send.mockResolvedValueOnce({
      canceled: true,
      id: "req-del",
      kind: "delete",
      device: null,
      afterRelease: false,
    });
    del.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await del.settle();
    expect(del.byTestId("keykeeper-recovery-after-cancel-fix")?.textContent?.trim()).toBe(
      "Someone may have your email. Change its password and turn on its own two-step login.",
    );
    expect(del.byTestId("keykeeper-recovery-after-cancel-action")).toBeNull();
    expect(del.byTestId("keykeeper-recovery-after-cancel-change-key")).toBeNull();
    closeMock.mockClear();
    del.byTestId<HTMLButtonElement>("keykeeper-recovery-after-cancel-close")!.click();
    await del.settle();
    expect(closeMock).toHaveBeenCalledWith({
      outcome: "canceled",
      fixAction: null,
      rotateKey: false,
    });
  });

  it("handles 404 ended requests and 400 cancel refusals", async () => {
    const ended = await render({
      request: makeRequest({ id: "req-404", kind: "code" }),
      source: null,
    });
    apiService.send.mockRejectedValueOnce(
      new ErrorResponse({ message: "This request has ended." }, 404),
    );
    ended.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await ended.settle();
    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "info",
      message: "This request has ended.",
    });
    expect(closeMock).toHaveBeenCalledWith({ outcome: "gone" });

    TestBed.resetTestingModule();
    const refused = await render({
      request: makeRequest({ id: "req-400", kind: "strict-off" }),
      source: null,
    });
    const policyRefusal =
      "Your organization's policy started this, so it can't be canceled. You can leave the organization before it ends.";
    apiService.send.mockRejectedValueOnce(new ErrorResponse({ message: policyRefusal }, 400));
    refused.byTestId<HTMLButtonElement>("keykeeper-recovery-prompt-cancel")!.click();
    await refused.settle();
    expect(refused.byTestId("keykeeper-recovery-prompt-error")?.textContent?.trim()).toBe(
      policyRefusal,
    );
    expect(closeMock).not.toHaveBeenCalled();
  });
});
