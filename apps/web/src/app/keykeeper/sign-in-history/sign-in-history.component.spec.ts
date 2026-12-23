// Keykeeper: tests for Settings, Security, "Sign-in history" (DESIGN.md,
// "Sign-in history and 'This wasn't me'").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { keykeeperSignInWhenWords } from "@bitwarden/common/auth/keykeeper/sign-ins";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DialogService, ToastService } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import { KeykeeperSignInHistoryComponent } from "./sign-in-history.component";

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

const LOCALE = "en-GB";
const when = (date: string) => keykeeperSignInWhenWords(date, translate, LOCALE)!;

const THIS_ID = "5f0e1d2c-3b4a-4958-8675-647382910abc";
const CLI_ID = "c0ffee00-cli";

function signIn(
  id: string,
  date: string,
  how: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    date,
    device: "Web vault in Firefox",
    deviceType: 10,
    deviceIdentifier: THIS_ID,
    thisDevice: true,
    canSignOut: true,
    how,
    ipAddress: "203.0.113.7",
    location: "Berlin, Germany",
    object: "keykeeperSignIn",
    ...extra,
  };
}

function answer(overrides: Record<string, unknown> = {}) {
  return {
    signedIn: [
      {
        deviceIdentifier: THIS_ID,
        device: "Web vault in Firefox",
        deviceType: 10,
        signedIn: "2026-10-01T12:00:00.000000Z",
        lastUsed: "2026-12-22T12:00:00.000000Z",
        thisDevice: true,
        canSignOut: true,
        object: "keykeeperSignedInDevice",
      },
      {
        deviceIdentifier: CLI_ID,
        device: "CLI on Linux",
        deviceType: 25,
        signedIn: "2026-12-22T11:59:00.000000Z",
        lastUsed: "2026-12-22T12:01:00.000000Z",
        thisDevice: false,
        canSignOut: true,
        object: "keykeeperSignedInDevice",
      },
    ],
    data: [
      signIn("pw", "2026-12-15T12:41:00.000000Z", "password"),
      signIn("cli", "2026-12-22T11:59:00.000000Z", "api-key", {
        device: "CLI on Linux",
        deviceType: 25,
        deviceIdentifier: CLI_ID,
        thisDevice: false,
        ipAddress: "127.0.0.1",
        location: null,
      }),
      signIn("sso", "2026-12-14T12:00:00.000000Z", "sso", {
        device: "An app on Android",
        deviceIdentifier: "old-phone",
        thisDevice: false,
        canSignOut: false,
      }),
      signIn("approved", "2026-12-13T12:00:00.000000Z", "device", {
        device: "An app on Android",
        deviceIdentifier: "old-phone",
        thisDevice: false,
        canSignOut: false,
      }),
      signIn("recovered", "2026-12-12T12:00:00.000000Z", "recovery", {
        device: "An app on Android",
        deviceIdentifier: "old-phone",
        thisDevice: false,
        canSignOut: false,
      }),
    ],
    keptDays: 90,
    locationSource: { name: "DB-IP", url: "https://db-ip.com" },
    object: "list",
    ...overrides,
  };
}

describe("KeykeeperSignInHistoryComponent", () => {
  let fixture: ComponentFixture<KeykeeperSignInHistoryComponent>;
  let apiService: MockProxy<ApiService>;
  let dialogService: MockProxy<DialogService>;
  let toastService: MockProxy<ToastService>;

  const el = () => fixture.nativeElement as HTMLElement;
  const byTestId = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const allByTestId = (id: string) =>
    Array.from(el().querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
  const textOf = (node: Element | null) => node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  async function mount(lists: unknown[]) {
    apiService = mock<ApiService>();
    dialogService = mock<DialogService>();
    toastService = mock<ToastService>();
    const answers = [...lists];
    apiService.send.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path === "/keykeeper/sign-ins") {
        const next = answers.length > 1 ? answers.shift() : answers[0];
        if (next instanceof Error || next instanceof ErrorResponse) {
          throw next;
        }
        return next;
      }
      if (method === "POST" && path === `/keykeeper/sign-ins/${CLI_ID}/sign-out`) {
        return { signedOut: "CLI on Linux", object: "keykeeperDeviceSignedOut" };
      }
      throw new Error(`Unexpected API call: ${method} ${path}`);
    });

    await TestBed.configureTestingModule({
      imports: [KeykeeperSignInHistoryComponent],
      providers: [
        { provide: ApiService, useValue: apiService },
        { provide: DialogService, useValue: dialogService },
        { provide: ToastService, useValue: toastService },
        { provide: I18nService, useValue: { t: translate, translationLocale: LOCALE } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperSignInHistoryComponent);
    await settle();
  }

  const signOutCalls = () => apiService.send.mock.calls.filter(([method]) => method === "POST");

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("lists the devices signed in now, with when each signed in and was last used", async () => {
    await mount([answer()]);

    expect(apiService.send).toHaveBeenCalledWith("GET", "/keykeeper/sign-ins", null, true, true);
    const devices = allByTestId("sign-in-history-device");
    expect(devices).toHaveLength(2);
    expect(textOf(devices[0].querySelector('[data-testid="sign-in-history-device-name"]'))).toBe(
      "Web vault in Firefox",
    );
    expect(textOf(devices[0].querySelector('[data-testid="sign-in-history-this-device"]'))).toBe(
      "This device",
    );
    expect(
      textOf(devices[0].querySelector('[data-testid="sign-in-history-device-signed-in"]')),
    ).toBe(`Signed in ${when("2026-10-01T12:00:00.000000Z")}`);
    expect(
      textOf(devices[0].querySelector('[data-testid="sign-in-history-device-last-used"]')),
    ).toBe(`Last used ${when("2026-12-22T12:00:00.000000Z")}`);
    expect(textOf(devices[1].querySelector('[data-testid="sign-in-history-device-name"]'))).toBe(
      "CLI on Linux",
    );
    expect(devices[1].querySelector('[data-testid="sign-in-history-this-device"]')).toBeNull();
  });

  it("says how to sign out this device, with no button for it", async () => {
    await mount([answer()]);

    const [thisDevice, cli] = allByTestId("sign-in-history-device");
    expect(textOf(thisDevice.querySelector('[data-testid="sign-in-history-use-log-out"]'))).toBe(
      "To sign out here, use Sign out in your account menu.",
    );
    expect(thisDevice.querySelector('[data-testid="sign-in-history-device-sign-out"]')).toBeNull();
    expect(textOf(cli.querySelector('[data-testid="sign-in-history-device-sign-out"]'))).toBe(
      "Sign out this device",
    );
    expect(cli.querySelector('[data-testid="sign-in-history-use-log-out"]')).toBeNull();
  });

  it("lists the sign-ins newest first, each in the design's words for its how", async () => {
    await mount([answer()]);

    const rows = allByTestId("sign-in-history-row-words").map(textOf);
    expect(rows).toEqual([
      `CLI on Linux (127.0.0.1), ${when("2026-12-22T11:59:00.000000Z")}, with an API key`,
      `Web vault in Firefox, Berlin, Germany (203.0.113.7), ${when("2026-12-15T12:41:00.000000Z")}, with your master password`,
      `An app on Android, Berlin, Germany (203.0.113.7), ${when("2026-12-14T12:00:00.000000Z")}, with single sign-on`,
      `An app on Android, Berlin, Germany (203.0.113.7), ${when("2026-12-13T12:00:00.000000Z")}, approved from another device`,
      `An app on Android, Berlin, Germany (203.0.113.7), ${when("2026-12-12T12:00:00.000000Z")}, by getting back in`,
    ]);
  });

  it("offers Sign out this device only on rows of another device signed in now", async () => {
    await mount([answer()]);

    const rows = allByTestId("sign-in-history-row");
    const signOutOn = rows.map(
      (row) => row.querySelector('[data-testid="sign-in-history-row-sign-out"]') != null,
    );
    expect(signOutOn).toEqual([true, false, false, false, false]);
    expect(textOf(rows[0].querySelector('[data-testid="sign-in-history-row-sign-out"]'))).toBe(
      "Sign out this device",
    );
    expect(textOf(rows[1].querySelector('[data-testid="sign-in-history-row-this-device"]'))).toBe(
      "This device",
    );
  });

  it("gives the location credit once under the list, and how long sign-ins are kept", async () => {
    await mount([answer()]);

    const credits = allByTestId("sign-in-history-location-credit");
    expect(credits).toHaveLength(1);
    expect(textOf(credits[0])).toBe("DB-IP");
    expect(credits[0].querySelector("a")?.getAttribute("href")).toBe("https://db-ip.com");
    expect(textOf(byTestId("sign-in-history-kept"))).toBe("Sign-ins are kept 90 days.");
  });

  it("gives no credit where the server gives none, or no row has a place", async () => {
    await mount([answer({ locationSource: null })]);
    expect(byTestId("sign-in-history-location-credit")).toBeNull();

    TestBed.resetTestingModule();
    const noPlaces = answer();
    noPlaces.data = noPlaces.data.map((row) => ({ ...row, location: null }));
    await mount([noPlaces]);
    expect(byTestId("sign-in-history-location-credit")).toBeNull();
  });

  it("asks first, then signs the device out and shows the list again", async () => {
    const after = answer();
    after.signedIn = after.signedIn.slice(0, 1);
    after.data = after.data.map((row) =>
      row.deviceIdentifier === CLI_ID ? { ...row, canSignOut: false } : row,
    );
    await mount([answer(), after]);
    dialogService.openSimpleDialog.mockImplementation(async () => {
      expect(signOutCalls()).toHaveLength(0);
      return true;
    });

    byTestId("sign-in-history-device-sign-out")!.click();
    await settle();

    expect(dialogService.openSimpleDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: { key: "keykeeperSignOutDeviceTitle", placeholders: ["CLI on Linux"] },
        content: { key: "keykeeperSignOutDeviceDesc" },
      }),
    );
    expect(translate("keykeeperSignOutDeviceTitle", "CLI on Linux")).toBe("Sign out CLI on Linux?");
    expect(translate("keykeeperSignOutDeviceDesc")).toContain(
      "Its session ends now, and anything it started to get back into your account is canceled.",
    );
    expect(signOutCalls()).toEqual([
      ["POST", `/keykeeper/sign-ins/${CLI_ID}/sign-out`, null, true, true],
    ]);
    expect(toastService.showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success", message: "CLI on Linux was signed out." }),
    );
    expect(allByTestId("sign-in-history-device")).toHaveLength(1);
    expect(byTestId("sign-in-history-row-sign-out")).toBeNull();
  });

  it("signs out from a row too", async () => {
    await mount([answer()]);
    dialogService.openSimpleDialog.mockResolvedValue(true);

    byTestId("sign-in-history-row-sign-out")!.click();
    await settle();

    expect(signOutCalls()).toEqual([
      ["POST", `/keykeeper/sign-ins/${CLI_ID}/sign-out`, null, true, true],
    ]);
  });

  it("sends nothing when the person says no", async () => {
    await mount([answer()]);
    dialogService.openSimpleDialog.mockResolvedValue(false);

    byTestId("sign-in-history-device-sign-out")!.click();
    await settle();

    expect(signOutCalls()).toHaveLength(0);
  });

  it("says in plain words when the list can't be read", async () => {
    await mount([new ErrorResponse({ message: "Too many requests" }, 429)]);

    expect(byTestId("sign-in-history-error")).not.toBeNull();
    expect(textOf(byTestId("sign-in-history-error"))).toBe(
      "That was tried too many times in a short while. Wait a minute, then try again.",
    );
    expect(byTestId("sign-in-history-device")).toBeNull();
  });
});
