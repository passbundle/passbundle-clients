// Keykeeper: tests for the page an email's "This wasn't me" opens (DESIGN.md,
// "Sign-in history and 'This wasn't me'").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { keykeeperSignInWhenWords } from "@bitwarden/common/auth/keykeeper/sign-ins";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { LINK_TOKEN, linkRoute, serverRefusal, translate } from "./email-links.spec-util";
import { KeykeeperNotMeLinkComponent } from "./not-me-link.component";

const LOCALE = "en-GB";
const AT = "2026-12-22T12:41:00.000000Z";

function about(overrides: Record<string, unknown> = {}) {
  return {
    device: "Web vault in Firefox",
    at: AT,
    how: "password",
    ipAddress: "203.0.113.7",
    location: "Berlin, Germany",
    locationSource: { name: "DB-IP", url: "https://db-ip.com" },
    newPasswordSet: false,
    object: "keykeeperNotMeLink",
    ...overrides,
  };
}

describe("KeykeeperNotMeLinkComponent", () => {
  let fixture: ComponentFixture<KeykeeperNotMeLinkComponent>;
  let apiService: MockProxy<ApiService>;

  const el = () => fixture.nativeElement as HTMLElement;
  const byTestId = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const textOf = (id: string) => byTestId(id)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  const calledPaths = () => apiService.send.mock.calls.map((call) => call[1]);

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  /** Opens the page; `answers` by path, an Error-like value to refuse. */
  async function open(answers: Record<string, unknown>, t: string | null = LINK_TOKEN) {
    apiService = mock<ApiService>();
    apiService.send.mockImplementation(async (_method: string, path: string) => {
      if (!(path in answers)) {
        throw new Error(`Unexpected API call: ${path}`);
      }
      const answer = answers[path];
      if (answer instanceof Error || (answer as { statusCode?: number })?.statusCode != null) {
        throw answer;
      }
      return answer;
    });
    await TestBed.configureTestingModule({
      imports: [KeykeeperNotMeLinkComponent],
      providers: [
        { provide: ActivatedRoute, useValue: linkRoute(t) },
        { provide: ApiService, useValue: apiService },
        { provide: I18nService, useValue: { t: translate, translationLocale: LOCALE } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperNotMeLinkComponent);
    await settle();
  }

  async function sayYes() {
    byTestId("not-me-confirm")!.click();
    await settle();
  }

  afterEach(() => TestBed.resetTestingModule());

  it("asks what the link is about, says so, and acts on nothing before the person says yes", async () => {
    await open({ "/keykeeper/not-me/about": about() });

    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/not-me/about",
      { token: LINK_TOKEN },
      false,
      true,
    );
    expect(textOf("not-me-question")).toBe(
      "Sign out Web vault in Firefox and change your master password?",
    );
    expect(textOf("not-me-device")).toBe("Web vault in Firefox");
    expect(textOf("not-me-when")).toBe(keykeeperSignInWhenWords(AT, translate, LOCALE));
    expect(textOf("not-me-how")).toBe("with your master password");
    expect(textOf("not-me-where")).toBe("Berlin, Germany (203.0.113.7)");
    expect(textOf("not-me-location-credit")).toBe("DB-IP");
    expect(textOf("not-me-confirm")).toBe("Sign it out");
    expect(calledPaths()).not.toContain("/keykeeper/not-me");
  });

  it("shows the address alone where there's no place, and no credit", async () => {
    await open({
      "/keykeeper/not-me/about": about({ location: null, locationSource: null }),
    });

    expect(byTestId("not-me-where")).toBeNull();
    expect(textOf("not-me-address")).toBe("203.0.113.7");
    expect(byTestId("not-me-location-credit")).toBeNull();
  });

  it("says how for a reset from a device that still unlocks", async () => {
    await open({ "/keykeeper/not-me/about": about({ how: null, newPasswordSet: true }) });

    expect(textOf("not-me-how")).toBe(
      "by setting a new master password on a device that was already unlocked",
    );
  });

  it("sends nothing for a link without a whole token", async () => {
    await open({}, "cut-short");

    expect(byTestId("email-link-incomplete")).not.toBeNull();
    expect(byTestId("not-me-confirm")).toBeNull();
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("on yes, sends the token only in the body, and says every device will ask for a new master password", async () => {
    await open({
      "/keykeeper/not-me/about": about(),
      "/keykeeper/not-me": {
        signedOut: "Web vault in Firefox",
        mustChangePassword: true,
        newPasswordSet: false,
        object: "keykeeperNotMe",
      },
    });

    await sayYes();

    expect(apiService.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/not-me",
      { token: LINK_TOKEN },
      false,
      true,
    );
    expect(textOf("not-me-done")).toBe(
      "Web vault in Firefox was signed out. Every device will ask for a new master password at its next unlock.",
    );
    expect(byTestId("not-me-change-key")).toBeNull();
    expect(byTestId("not-me-confirm")).toBeNull();
  });

  it("after someone else set a new master password there, sends the person to get back in their own way", async () => {
    await open({
      "/keykeeper/not-me/about": about({ how: "recovery", newPasswordSet: true }),
      "/keykeeper/not-me": {
        signedOut: "An app on Android",
        mustChangePassword: false,
        newPasswordSet: true,
      },
    });

    await sayYes();

    expect(textOf("not-me-done")).toBe(
      "An app on Android was signed out. It set a new master password, which you don't know. Set your own from PassBundle's app on a phone or computer of yours that still unlocks: it won't ask for the one that device set.",
    );
    expect(textOf("not-me-change-key")).toBe(
      "Once you're back in, change your encryption key in Settings, Security, Keys.",
    );
  });

  it("says only that the device was signed out for an account without a master password", async () => {
    await open({
      "/keykeeper/not-me/about": about({ how: "sso" }),
      "/keykeeper/not-me": { signedOut: "Web vault in Firefox", mustChangePassword: false },
    });

    await sayYes();

    expect(textOf("not-me-done")).toBe("Web vault in Firefox was signed out.");
  });

  it("says the server's refusal of the link in its words, with no button", async () => {
    const words = "This link doesn't work any more. It works once, for 7 days.";
    await open({ "/keykeeper/not-me/about": serverRefusal(words, 404) });

    expect(textOf("not-me-refused")).toBe(words);
    expect(byTestId("not-me-question")).toBeNull();
    expect(byTestId("not-me-confirm")).toBeNull();
  });

  it("says the server's refusal after yes in its words, with no button", async () => {
    const words = "This link doesn't work any more. It works once, for 7 days.";
    await open({
      "/keykeeper/not-me/about": about(),
      "/keykeeper/not-me": serverRefusal(words, 404),
    });

    await sayYes();

    expect(textOf("not-me-refused")).toBe(words);
    expect(byTestId("not-me-confirm")).toBeNull();
    expect(byTestId("not-me-done")).toBeNull();
  });
});
