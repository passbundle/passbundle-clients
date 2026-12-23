// Keykeeper: tests for the page "This wasn't me: cancel it" and "Keep my
// account" open (DESIGN.md, "Notices and Cancel", "Cancel", and "After a
// Cancel, the fix for what it shows").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { LINK_TOKEN, linkRoute, serverRefusal, translate } from "./email-links.spec-util";
import { KeykeeperRecoveryCancelLinkComponent } from "./recovery-cancel-link.component";

describe("KeykeeperRecoveryCancelLinkComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryCancelLinkComponent>;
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

  /** What the server says a link would cancel: a recovery code's request, by default. */
  const CODE_ABOUT = {
    kind: "code",
    device: "An app on Android",
    startedAt: "2026-12-22T10:41:00.000000Z",
    endsAt: "2099-12-25T10:41:00.000000Z",
    object: "keykeeperCancelLink",
  };

  async function open(t: string | null = LINK_TOKEN, about: unknown = CODE_ABOUT) {
    apiService = mock<ApiService>();
    if (about instanceof Error || about instanceof ErrorResponse) {
      apiService.send.mockRejectedValueOnce(about);
    } else {
      apiService.send.mockResolvedValueOnce(about);
    }
    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryCancelLinkComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: linkRoute(t) },
        { provide: ApiService, useValue: apiService },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-GB" } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperRecoveryCancelLinkComponent);
    await settle();
  }

  async function sayYes() {
    byTestId("recovery-cancel-confirm")!.click();
    await settle();
  }

  afterEach(() => TestBed.resetTestingModule());

  it("asks what the link is about first, by the token in the body, and changes nothing", async () => {
    await open();

    expect(apiService.send).toHaveBeenCalledTimes(1);
    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/cancel-by-email/about",
      { token: LINK_TOKEN },
      false,
      true,
    );
    expect(apiService.send.mock.calls[0][1]).not.toContain(LINK_TOKEN);
  });

  it("for a request to get in, asks to cancel it, saying what it is, the device, and when it ends", async () => {
    await open();

    expect(textOf("recovery-cancel-question")).toBe(
      "Cancel this request to get into your account?",
    );
    expect(textOf("recovery-cancel-what")).toBe(
      "Someone is getting back into your account with your recovery code.",
    );
    expect(textOf("recovery-cancel-device")).toBe("An app on Android");
    expect(textOf("recovery-cancel-ends")).toMatch(/^10:41\s?AM on 25 December$|^\d{1,2}:41/);
    expect(textOf("recovery-cancel-confirm")).toBe("Cancel it");
    expect(apiService.send).not.toHaveBeenCalledWith(
      "POST",
      "/keykeeper/recovery/cancel-by-email",
      expect.anything(),
      false,
      true,
    );
  });

  it("for a delete, asks to keep the account, with Keep my account", async () => {
    await open(LINK_TOKEN, {
      kind: "delete",
      device: null,
      startedAt: "2026-12-22T10:41:00.000000Z",
      endsAt: "2099-12-29T10:41:00.000000Z",
      object: "keykeeperCancelLink",
    });

    expect(textOf("recovery-cancel-question")).toBe("Keep your account?");
    expect(textOf("recovery-cancel-what")).toBe(
      "The request to delete it by email link will be canceled.",
    );
    expect(byTestId("recovery-cancel-device")).toBeNull();
    expect(textOf("recovery-cancel-confirm")).toBe("Keep my account");
  });

  it("for a request an organization's policy started, says this link can't cancel it and what's left to do, with nothing to press", async () => {
    await open(LINK_TOKEN, {
      kind: "strict-off",
      device: null,
      startedAt: "2026-12-22T10:41:00.000000Z",
      endsAt: "2099-12-29T10:41:00.000000Z",
      mayCancel: false,
      object: "keykeeperCancelLink",
    });

    expect(textOf("recovery-cancel-question")).toBe(
      "Your organization's policy started this, so it can't be canceled.",
    );
    expect(textOf("recovery-cancel-what")).toMatch(/^Strict turns off on .+ at .+\.$/);
    expect(textOf("recovery-cancel-policy")).toBe("You can leave the organization before it ends.");
    expect(byTestId("recovery-cancel-device")).toBeNull();
    expect(byTestId("recovery-cancel-confirm")).toBeNull();
    expect(apiService.send).toHaveBeenCalledTimes(1);
  });

  it("offers Cancel it when the link can cancel what it names", async () => {
    await open(LINK_TOKEN, { ...CODE_ABOUT, mayCancel: true });

    expect(textOf("recovery-cancel-question")).toBe(
      "Cancel this request to get into your account?",
    );
    expect(byTestId("recovery-cancel-policy")).toBeNull();
    expect(textOf("recovery-cancel-confirm")).toBe("Cancel it");
  });

  it("says no end for a request whose wait is over", async () => {
    await open(LINK_TOKEN, { ...CODE_ABOUT, endsAt: "2026-12-01T10:41:00.000000Z" });

    expect(textOf("recovery-cancel-device")).toBe("An app on Android");
    expect(byTestId("recovery-cancel-ends")).toBeNull();
  });

  it("says a link that doesn't work, and offers nothing to press", async () => {
    await open(
      LINK_TOKEN,
      serverRefusal("This link doesn't work any more. The request may have ended already.", 404),
    );

    expect(textOf("recovery-cancel-refused")).toBe(
      "This link doesn't work any more. The request may have ended already.",
    );
    expect(byTestId("recovery-cancel-confirm")).toBeNull();
    expect(byTestId("recovery-cancel-ask-again")).toBeNull();
  });

  it("asks again after too many requests", async () => {
    await open(LINK_TOKEN, new ErrorResponse({ message: "Too many requests" }, 429));
    expect(textOf("recovery-cancel-refused")).toBe("Too many requests");
    expect(byTestId("recovery-cancel-confirm")).toBeNull();

    apiService.send.mockResolvedValueOnce(CODE_ABOUT);
    byTestId("recovery-cancel-ask-again")!.click();
    await settle();

    expect(textOf("recovery-cancel-question")).toBe(
      "Cancel this request to get into your account?",
    );
    expect(byTestId("recovery-cancel-refused")).toBeNull();
  });

  it.each([null, "", "cut-short", LINK_TOKEN + "x"])(
    "sends nothing for a link without a whole token (%s)",
    async (t) => {
      await open(t);

      expect(textOf("email-link-incomplete")).toBe(
        "This link isn't complete. Open it again from your email.",
      );
      expect(byTestId("recovery-cancel-confirm")).toBeNull();
      expect(apiService.send).not.toHaveBeenCalled();
    },
  );

  it("on yes, sends the token only in the request's body, with no session", async () => {
    await open();
    apiService.send.mockResolvedValue({
      canceled: true,
      id: "req-1",
      kind: "strict-off",
      device: "Web vault in Firefox",
      afterRelease: false,
      object: "keykeeperRecoveryCanceled",
    });

    await sayYes();

    expect(apiService.send).toHaveBeenCalledTimes(2);
    expect(apiService.send).toHaveBeenLastCalledWith(
      "POST",
      "/keykeeper/recovery/cancel-by-email",
      { token: LINK_TOKEN },
      false,
      true,
    );
    expect(apiService.send.mock.calls[1][1]).not.toContain(LINK_TOKEN);
    expect(textOf("recovery-cancel-done")).toBe("It's canceled.");
    expect(byTestId("recovery-cancel-fix")).toBeNull();
    expect(byTestId("recovery-cancel-sign-in")).toBeNull();
  });

  it.each([
    [
      "code",
      "Someone has your recovery code. Make a new one.",
      "/settings/security/getting-back-in",
    ],
    [
      "second-step",
      "Someone knows your master password. Change it.",
      "/settings/security/password",
    ],
    [
      "pin-reset",
      "Someone has An app on Android unlocked. Sign it out.",
      "/settings/security/sign-in-history",
    ],
  ])(
    "after a %s request, gives the fix with a link to sign in and do it",
    async (kind, fix, route) => {
      await open();
      apiService.send.mockResolvedValue({
        canceled: true,
        id: "req-1",
        kind,
        device: "An app on Android",
        afterRelease: false,
      });

      await sayYes();

      expect(textOf("recovery-cancel-done")).toBe("It's canceled.");
      expect(textOf("recovery-cancel-fix")).toBe(fix);
      expect(byTestId("recovery-cancel-after-release")).toBeNull();
      expect(textOf("recovery-cancel-sign-in")).toBe("Sign in to fix it");
      expect(byTestId("recovery-cancel-sign-in")!.getAttribute("href")).toBe(route);
    },
  );

  it("after a delete, says the account is kept and to fix the email, with nothing to sign in to", async () => {
    await open();
    apiService.send.mockResolvedValue({
      canceled: true,
      id: "req-1",
      kind: "delete",
      device: null,
      afterRelease: false,
    });

    await sayYes();

    expect(textOf("recovery-cancel-done")).toBe("It's canceled.");
    expect(textOf("recovery-cancel-delete-kept")).toBe("Your account won't be deleted.");
    expect(textOf("recovery-cancel-fix")).toBe(
      "Someone may have your email. Change its password and turn on its own two-step login.",
    );
    expect(byTestId("recovery-cancel-sign-in")).toBeNull();
  });

  it("after release, says to change the encryption key too", async () => {
    await open();
    apiService.send.mockResolvedValue({
      canceled: true,
      id: "req-1",
      kind: "code",
      device: "An app on Android",
      afterRelease: true,
    });

    await sayYes();

    expect(textOf("recovery-cancel-fix")).toBe("Someone has your recovery code. Make a new one.");
    expect(textOf("recovery-cancel-after-release")).toBe(
      "It was canceled after that device received your vault's key. Change your encryption key to lock it out.",
    );
  });

  it("after release with no other fix, links to the key change", async () => {
    await open();
    apiService.send.mockResolvedValue({
      canceled: true,
      id: "req-1",
      kind: "strict-off",
      device: null,
      afterRelease: true,
    });

    await sayYes();

    expect(byTestId("recovery-cancel-fix")).toBeNull();
    expect(byTestId("recovery-cancel-after-release")).not.toBeNull();
    expect(byTestId("recovery-cancel-sign-in")!.getAttribute("href")).toBe(
      "/settings/security/security-keys",
    );
  });

  it.each([
    [404, "This link doesn't work any more. The request may have ended already."],
    [
      400,
      "Your organization's policy started this, so it can't be canceled. You can leave the organization before it ends.",
    ],
  ])("says the server's %s refusal in its words, and offers no button", async (status, words) => {
    await open();
    apiService.send.mockRejectedValue(serverRefusal(words, status));

    await sayYes();

    expect(textOf("recovery-cancel-refused")).toBe(words);
    expect(byTestId("recovery-cancel-confirm")).toBeNull();
    expect(byTestId("recovery-cancel-done")).toBeNull();
  });

  it("lets the person try again after too many requests", async () => {
    await open();
    apiService.send.mockRejectedValueOnce(new ErrorResponse({ message: "Too many requests" }, 429));

    await sayYes();

    expect(textOf("recovery-cancel-refused")).toBe("Too many requests");
    expect(byTestId("recovery-cancel-confirm")).not.toBeNull();
  });
});
