// Keykeeper: tests for the page a cancel email's "That wasn't me: sign that
// device out" opens (DESIGN.md, "Cancel").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { LINK_TOKEN, linkRoute, serverRefusal, translate } from "./email-links.spec-util";
import { KeykeeperRecoverySignOutLinkComponent } from "./recovery-sign-out-link.component";

describe("KeykeeperRecoverySignOutLinkComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoverySignOutLinkComponent>;
  let apiService: MockProxy<ApiService>;

  const el = () => fixture.nativeElement as HTMLElement;
  const byTestId = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const textOf = (id: string) => byTestId(id)?.textContent?.replace(/\s+/g, " ").trim() ?? null;

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  }

  async function open(t: string | null = LINK_TOKEN) {
    apiService = mock<ApiService>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoverySignOutLinkComponent],
      providers: [
        { provide: ActivatedRoute, useValue: linkRoute(t) },
        { provide: ApiService, useValue: apiService },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-GB" } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperRecoverySignOutLinkComponent);
    await settle();
  }

  async function sayYes() {
    byTestId("recovery-sign-out-confirm")!.click();
    await settle();
  }

  afterEach(() => TestBed.resetTestingModule());

  it("says what it does first, and sends nothing before the person says yes", async () => {
    await open();

    expect(textOf("recovery-sign-out-question")).toBe(
      "Sign out the device that canceled your request?",
    );
    expect(textOf("recovery-sign-out-what")).toBe(
      "It's signed out of your account, and anything it started to get back in is canceled.",
    );
    expect(textOf("recovery-sign-out-confirm")).toBe("Sign it out");
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("sends nothing for a link without a whole token", async () => {
    await open(null);

    expect(byTestId("email-link-incomplete")).not.toBeNull();
    expect(byTestId("recovery-sign-out-confirm")).toBeNull();
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("on yes, sends the token only in the body, and names the device signed out", async () => {
    await open();
    apiService.send.mockResolvedValue({
      signedOut: "Web vault in Firefox",
      object: "keykeeperDeviceSignedOut",
    });

    await sayYes();

    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/sign-out-by-email",
      { token: LINK_TOKEN },
      false,
      true,
    );
    expect(textOf("recovery-sign-out-done")).toBe(
      "Web vault in Firefox was signed out. Start getting back in again.",
    );
    expect(byTestId("recovery-sign-out-confirm")).toBeNull();
  });

  it.each([
    [404, "This link doesn't work any more. The request may have ended already."],
    [
      400,
      "That device has shown your master password or your second step since this started, so it can't be signed out from an email. If it isn't yours, change your master password.",
    ],
    [
      400,
      "Your account is set to Strict, so a device can't be signed out from an email. Sign it out from Settings, Sign-in history, on a device you're signed in to.",
    ],
  ])("says the server's %s refusal in its words, and offers no button", async (status, words) => {
    await open();
    apiService.send.mockRejectedValue(serverRefusal(words, status));

    await sayYes();

    expect(textOf("recovery-sign-out-refused")).toBe(words);
    expect(byTestId("recovery-sign-out-confirm")).toBeNull();
    expect(byTestId("recovery-sign-out-done")).toBeNull();
  });
});
