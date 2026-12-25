// Keykeeper: the emailed delete link starts a 7-day wait instead of deleting
// (DESIGN.md, "Deleting an account", "By the emailed link"), the page says
// the date it ends, and its refusals are the server's words. An organization's
// only owner isn't deleted then: the page stays, and says that instead.

import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { keykeeperRecoveryWhen } from "@bitwarden/common/auth/keykeeper/recovery-request";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  EnvironmentService,
  Region,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { ToastService } from "@bitwarden/components";

import * as brandMessages from "../../../../../brand/messages.en.json";

import { VerifyRecoverDeleteComponent } from "./verify-recover-delete.component";

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;
const translate = (key: string, ...args: string[]) => {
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
};

function serverError(message: string, status: number) {
  return new ErrorResponse(
    {
      message,
      validationErrors: { "": [message] },
      errorModel: { message, object: "error" },
      error: "",
      error_description: "",
      object: "error",
    },
    status,
  );
}

describe("VerifyRecoverDeleteComponent", () => {
  let router: MockProxy<Router>;
  let apiService: MockProxy<ApiService>;
  let toastService: MockProxy<ToastService>;
  let component: VerifyRecoverDeleteComponent;

  beforeEach(() => {
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    apiService = mock<ApiService>();
    toastService = mock<ToastService>();
    component = new VerifyRecoverDeleteComponent(
      router,
      apiService,
      { t: translate, translationLocale: "en-US" } as unknown as I18nService,
      {
        queryParams: of({ userId: "user-1", token: "the.jwt.token", email: "ana@example.test" }),
      } as unknown as ActivatedRoute,
      toastService,
    );
    component.ngOnInit();
  });

  it("sends nothing before the person presses the button", () => {
    expect(apiService.postAccountRecoverDeleteToken).not.toHaveBeenCalled();
    expect(apiService.send).not.toHaveBeenCalled();
  });

  it("says the date the account will be deleted, and who can keep it", async () => {
    const endsAt = "2026-12-29T18:41:00.000000Z";
    apiService.send.mockResolvedValue({ endsAt, object: "keykeeperDeleteRequest" });

    await component.submit();

    expect(apiService.send).toHaveBeenCalledWith(
      "POST",
      "/accounts/delete-recover-token",
      { userId: "user-1", token: "the.jwt.token" },
      false,
      true,
    );
    const when = keykeeperRecoveryWhen(endsAt, "en-US")!;
    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "success",
      message: `Your account will be deleted on ${when.date} at ${when.time}. Every device you're signed in on, and your email, can keep it until then.`,
    });
    expect(when.date).toMatch(/^December (29|30)$/);
    expect(toastService.showToast).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(["/"]);
  });

  it("says 7 days when the answer has no date", async () => {
    apiService.send.mockResolvedValue(null);

    await component.submit();

    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "success",
      message:
        "Your account will be deleted in 7 days. Every device you're signed in on, and your email, can keep it until then.",
    });
  });

  describe("for an organization's only owner, whose account stays", () => {
    const CONTACT_PAGE = "https://passbundle.example/contact/";
    const endsAt = "2026-12-29T18:41:00.000000Z";

    async function follow(region: Region, onlyOwnerOf: string[]) {
      apiService.send.mockResolvedValue({ endsAt, onlyOwnerOf, object: "keykeeperDeleteRequest" });
      const i18n = {
        t: (key: string, ...args: string[]) =>
          key === "keykeeperContactPage" ? CONTACT_PAGE : translate(key, ...args),
        translationLocale: "en-US",
      };
      await TestBed.configureTestingModule({
        imports: [VerifyRecoverDeleteComponent],
        providers: [
          provideRouter([]),
          { provide: ApiService, useValue: apiService },
          { provide: I18nService, useValue: i18n },
          { provide: ToastService, useValue: toastService },
          {
            provide: ActivatedRoute,
            useValue: {
              queryParams: of({
                userId: "user-1",
                token: "the.jwt.token",
                email: "m@example.test",
              }),
            },
          },
          {
            provide: EnvironmentService,
            useValue: { globalEnvironment$: of({ getRegion: () => region }) },
          },
        ],
      }).compileComponents();
      const fixture = TestBed.createComponent(VerifyRecoverDeleteComponent);
      fixture.detectChanges();
      await fixture.componentInstance.submit();
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it("says so, what to do, and who can help, and nothing about a deletion that isn't coming", async () => {
      const el = await follow(Region.US, ["Harbor Print Co"]);

      const when = keykeeperRecoveryWhen(endsAt, "en-US")!;
      const said = el
        .querySelector('[data-testid="keykeeper-delete-stays"]')
        ?.textContent?.replace(/\s+/g, " ");
      expect(said).toContain(
        `You're the only owner of Harbor Print Co, so your account won't be deleted unless you first make someone else an owner or delete Harbor Print Co. If you do that before ${when.date} at ${when.time}, it will be deleted then.`,
      );
      expect(said).toContain("If you can't sign in to do that, we can help. Contact us");
      expect(el.querySelector('[data-testid="keykeeper-contact-us"]')?.getAttribute("href")).toBe(
        CONTACT_PAGE,
      );
      expect(el.querySelector("form")).toBeNull();
      expect(el.querySelector('a[href="/login"]')).not.toBeNull();
      expect(toastService.showToast).not.toHaveBeenCalled();
    });

    it("names the person who runs the server on anyone else's", async () => {
      const el = await follow(Region.SelfHosted, ["Delgado Family", "Harbor Print Co"]);

      expect(el.textContent).toContain(
        "You're the only owner of Delgado Family and Harbor Print Co,",
      );
      expect(el.textContent).toContain(
        "If you can't sign in to do that, ask the person who runs this server.",
      );
      expect(el.querySelector('[data-testid="keykeeper-contact-us"]')).toBeNull();
    });
  });

  it.each([
    "This link doesn't work any more. Ask for a new one from the sign-in page.",
    "Your account is set to Strict, so it can't be deleted from an email link. Delete it in PassBundle's Settings, with your master password.",
  ])("shows the server's refusal: %s", async (refusal) => {
    apiService.send.mockRejectedValue(serverError(refusal, 400));

    await component.submit();

    expect(toastService.showToast).toHaveBeenCalledWith({ variant: "error", message: refusal });
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("shows the server's own words when there were too many requests", async () => {
    apiService.send.mockRejectedValue(new ErrorResponse({ message: "Too many requests" }, 429));

    await component.submit();

    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "error",
      message: "Too many requests",
    });
  });
});
