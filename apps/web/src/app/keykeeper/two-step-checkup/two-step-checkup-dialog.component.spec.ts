import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";

import { TwoStepCheckupProvider } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DIALOG_DATA, DialogRef } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  firstCheckupMethod,
  KeykeeperTwoStepCheckupDialogComponent,
} from "./two-step-checkup-dialog.component";

// bit-dialog's footer watches its scrolling with one; jsdom has none.
(global as unknown as { IntersectionObserver?: unknown }).IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

/** What a browser's security key gives back, enough for serializeWebAuthnAssertion. */
const ASSERTION = {
  id: "key-1",
  rawId: bytes(1, 2, 3),
  type: "public-key",
  getClientExtensionResults: () => ({}),
  response: {
    authenticatorData: bytes(4),
    clientDataJSON: bytes(5),
    signature: bytes(6),
  },
};

/** The server's "Two factor required" answer, with the check-up's own key challenge. */
const KEY_ASKED = new ErrorResponse(
  {
    message: "Two factor required.",
    error: "invalid_grant",
    TwoFactorProviders2: {
      "7": { challenge: "Y2hhbGxlbmdl", allowCredentials: [{ id: "a2V5", type: "public-key" }] },
    },
  },
  400,
);

describe("Check it, for the second step's check-up", () => {
  let fixture: ComponentFixture<KeykeeperTwoStepCheckupDialogComponent>;
  let dialogRef: { close: jest.Mock };
  let send: jest.Mock;
  let navigate: jest.Mock;
  let credentialsGet: jest.Mock;
  let works: boolean;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent?.replace(/\s+/g, " ").trim();

  async function settle() {
    for (let i = 0; i < 5; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    fixture.detectChanges();
  }

  async function render(providers: TwoStepCheckupProvider[], webAuthn = true) {
    works = true;
    dialogRef = { close: jest.fn() };
    navigate = jest.fn(async () => true);
    credentialsGet = jest.fn(async () => ASSERTION);
    send = jest.fn(async (_method: string, _path: string, body: Record<string, unknown>) => {
      if (body.twoFactorToken == null) {
        throw KEY_ASKED;
      }
      return { works, object: "keykeeperTwoStepCheckup" };
    });
    if (webAuthn) {
      Object.defineProperty(globalThis, "PublicKeyCredential", {
        value: class {},
        configurable: true,
      });
      Object.defineProperty(navigator, "credentials", {
        value: { get: credentialsGet },
        configurable: true,
      });
    } else {
      delete (globalThis as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    }

    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepCheckupDialogComponent],
      providers: [
        { provide: DIALOG_DATA, useValue: { providers } },
        { provide: DialogRef, useValue: dialogRef },
        { provide: ApiService, useValue: { send } },
        { provide: I18nService, useValue: { t: translate } },
        { provide: Router, useValue: { navigate } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperTwoStepCheckupDialogComponent);
    await settle();
  }

  async function typeCode(code: string) {
    const input = el().querySelector<HTMLInputElement>('[data-testid="two-step-checkup-code"]')!;
    input.value = code;
    input.dispatchEvent(new Event("input"));
    byId("two-step-checkup-check")!.click();
    await settle();
  }

  afterEach(() => {
    delete (globalThis as { PublicKeyCredential?: unknown }).PublicKeyCredential;
    TestBed.resetTestingModule();
  });

  it("asks for the authenticator app's 6-digit code, and says It works.", async () => {
    await render([TwoStepCheckupProvider.Authenticator]);

    expect(text("two-step-checkup-code-prompt")).toBe(
      "Enter the 6-digit code your authenticator app shows.",
    );
    await typeCode("123 456");

    expect(send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/two-step-checkup",
      { twoFactorProvider: 0, twoFactorToken: "123456" },
      true,
      true,
    );
    expect(text("two-step-checkup-works")).toBe("It works.");
    byId("two-step-checkup-close")!.click();
    expect(dialogRef.close).toHaveBeenCalledWith("works");
  });

  it("says when it didn't work, with a way to Settings, Two-step login", async () => {
    await render([TwoStepCheckupProvider.Authenticator]);
    works = false;

    await typeCode("000000");

    expect(text("two-step-checkup-failed")).toContain(
      "That didn't work. Set it up again or use another way.",
    );
    expect(byId("two-step-checkup-works")).toBeNull();
    byId("two-step-checkup-settings")!.click();
    await settle();
    expect(dialogRef.close).toHaveBeenCalledWith("failed");
    expect(navigate).toHaveBeenCalledWith(["/settings/security/two-factor"]);
  });

  it("prefers the security key where there's an authenticator app too, and checks a touch of it", async () => {
    await render([TwoStepCheckupProvider.Authenticator, TwoStepCheckupProvider.WebAuthn]);

    expect(byId("two-step-checkup-key-prompt")).not.toBeNull();
    expect(text("two-step-checkup-use-authenticator")).toBe("Use my authenticator app instead");
    byId("two-step-checkup-use-key")!.click();
    await settle();

    // Once without the key's answer for the check-up's own challenge, then with it.
    expect(send.mock.calls[0][2]).toEqual({ twoFactorProvider: 7 });
    const asked = credentialsGet.mock.calls[0][0].publicKey;
    expect(asked.challenge).toBeInstanceOf(Uint8Array);
    expect(send.mock.calls[1][2].twoFactorProvider).toBe(7);
    expect(JSON.parse(send.mock.calls[1][2].twoFactorToken)).toEqual(
      expect.objectContaining({ id: "key-1", type: "public-key" }),
    );
    expect(text("two-step-checkup-works")).toBe("It works.");
  });

  it("switches to the authenticator app on Use my authenticator app instead", async () => {
    await render([TwoStepCheckupProvider.Authenticator, TwoStepCheckupProvider.WebAuthn]);
    byId("two-step-checkup-use-authenticator")!.click();
    await settle();

    expect(byId("two-step-checkup-key-prompt")).toBeNull();
    await typeCode("123456");
    expect(send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/two-step-checkup",
      { twoFactorProvider: 0, twoFactorToken: "123456" },
      true,
      true,
    );
  });

  it("offers no switch for a key alone, and says so when the browser gives no key back", async () => {
    await render([TwoStepCheckupProvider.WebAuthn]);
    expect(byId("two-step-checkup-use-authenticator")).toBeNull();
    credentialsGet.mockResolvedValue(null);

    byId("two-step-checkup-use-key")!.click();
    await settle();

    expect(text("two-step-checkup-error")).toBe(
      "Your browser didn't return a security key. Try again.",
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks a YubiKey for its code", async () => {
    await render([TwoStepCheckupProvider.YubiKey]);
    expect(text("two-step-checkup-code-prompt")).toBe("Put your YubiKey in and touch it.");
    await typeCode("cccccbdefghijklmnopqrstuvwxyz");
    expect(send.mock.calls[0][2]).toEqual({
      twoFactorProvider: 3,
      twoFactorToken: "cccccbdefghijklmnopqrstuvwxyz",
    });
  });

  it("shows the server's refusal in its words", async () => {
    await render([TwoStepCheckupProvider.Authenticator]);
    send.mockRejectedValue(new ErrorResponse({ message: "Too many requests" }, 429));

    await typeCode("123456");

    expect(text("two-step-checkup-error")).toBe("Too many requests");
    expect(byId("two-step-checkup-works")).toBeNull();
  });

  it("starts with the authenticator app when this browser can't use a key", () => {
    expect(firstCheckupMethod([0, 7], false)).toBe("authenticator");
    expect(firstCheckupMethod([0, 7], true)).toBe("key");
    expect(firstCheckupMethod([3], true)).toBe("yubikey");
  });
});
