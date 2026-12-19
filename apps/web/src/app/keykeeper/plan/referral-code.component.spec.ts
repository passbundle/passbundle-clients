import { ComponentFixture, TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { mock, MockProxy } from "jest-mock-extended";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { KeykeeperPlanEnforced } from "@bitwarden/common/billing/keykeeper/keykeeper-plan";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { PlanWhose } from "@bitwarden/common/billing/keykeeper/plan-words";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ToastService } from "@bitwarden/components";

import { referralCodeFrom, referralLink } from "./referral-code";
import { KeykeeperReferralCodeComponent } from "./referral-code.component";

function plan(fields: Partial<KeykeeperPlanEnforced>): KeykeeperPlanEnforced {
  return {
    enforced: true,
    plan: "premium",
    state: "active",
    freeUntil: null,
    freeWhy: null,
    until: null,
    renews: true,
    endsAt: null,
    storageGb: 5,
    people: null,
    coveredBy: null,
    canManage: true,
    canPay: true,
    ownersOnlyFrom: null,
    sharedItemsOpen: true,
    ...fields,
  };
}

const person: PlanWhose = { kind: "person" };

// Keykeeper: a plan's referral code on the Plan page, for whoever manages the
// plan (DESIGN.md, "Perks, referral codes and the price lock", "Referral codes").
describe("KeykeeperReferralCodeComponent", () => {
  let fixture: ComponentFixture<KeykeeperReferralCodeComponent>;
  let api: MockProxy<ApiService>;
  let platformUtils: MockProxy<PlatformUtilsService>;
  let toastService: MockProxy<ToastService>;

  async function render(answer: unknown, p: KeykeeperPlanEnforced = plan({}), whose = person) {
    api = mock<ApiService>();
    // Upstream's ApiService throws an ErrorResponse, which isn't an Error, for a server's refusal.
    if (answer instanceof Error || answer instanceof ErrorResponse) {
      api.send.mockRejectedValue(answer);
    } else {
      api.send.mockResolvedValue(answer);
    }
    platformUtils = mock<PlatformUtilsService>();
    toastService = mock<ToastService>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperReferralCodeComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: PlatformUtilsService, useValue: platformUtils },
        { provide: ToastService, useValue: toastService },
        {
          provide: I18nService,
          useValue: {
            t: (key: string, ...values: string[]) =>
              key.startsWith("keykeeper") ? translate(key, ...values) : key,
            translationLocale: "en-US",
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperReferralCodeComponent);
    fixture.componentRef.setInput("plan", p);
    fixture.componentRef.setInput("whose", whose);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const text = (testId: string) =>
    fixture.debugElement
      .queryAll(By.css(`[data-testid="${testId}"]`))
      .map((e) => (e.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ").trim());
  const button = (testId: string) =>
    fixture.debugElement.query(By.css(`[data-testid="${testId}"]`))
      ?.nativeElement as HTMLButtonElement;

  it("shows the code with Copy and Copy link, and the share", async () => {
    await render({ code: "ABCD2345", sharePercent: 20 });

    expect(api.send).toHaveBeenCalledWith("GET", "/keykeeper/referral-code", null, true, true);
    expect(text("keykeeper-referral-code")).toEqual(["Your referral code: ABCD2345"]);
    expect(button("keykeeper-referral-copy").textContent?.trim()).toBe("Copy");
    expect(button("keykeeper-referral-copy-link").textContent?.trim()).toBe("Copy link");
    expect(text("keykeeper-referral-share")).toEqual([
      "When someone signs up with your code and pays, you get 20% of what they pay, for as long as they pay.",
    ]);
  });

  it("copies the code", async () => {
    await render({ code: "ABCD2345", sharePercent: 20 });

    button("keykeeper-referral-copy").click();

    expect(platformUtils.copyToClipboard).toHaveBeenCalledWith("ABCD2345");
    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "success",
      message: "Copied your referral code",
    });
  });

  it("copies a link to the web vault's sign-up page with the code filled in", async () => {
    await render({ code: "ABCD2345", sharePercent: 20 });

    button("keykeeper-referral-copy-link").click();

    expect(platformUtils.copyToClipboard).toHaveBeenCalledWith(
      `${window.location.origin}${window.location.pathname}#/signup?code=ABCD2345`,
    );
    expect(toastService.showToast).toHaveBeenCalledWith({
      variant: "success",
      message: "Copied the sign-up link",
    });
  });

  it("leaves the share out where it's 0", async () => {
    await render({ code: "ABCD2345", sharePercent: 0 });

    expect(text("keykeeper-referral-code")).toEqual(["Your referral code: ABCD2345"]);
    expect(text("keykeeper-referral-share")).toEqual([]);
  });

  it("asks for an organization's and an MSP's code as their Plan pages ask for their plan", async () => {
    await render({ code: "ORGC0DE2", sharePercent: 20 }, plan({ plan: "business" }), {
      kind: "organization",
      id: "org-1",
      name: "Acme Dental",
    });
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/referral-code?organization=org-1",
      null,
      true,
      true,
    );
    expect(text("keykeeper-referral-code")).toEqual(["Your referral code: ORGC0DE2"]);

    TestBed.resetTestingModule();
    await render({ code: "MSPC0DE2", sharePercent: 20 }, plan({ plan: "msp" }), {
      kind: "msp",
      id: "msp-1",
      name: "Contoso IT",
    });
    expect(api.send).toHaveBeenCalledWith(
      "GET",
      "/keykeeper/referral-code?msp=msp-1",
      null,
      true,
      true,
    );
  });

  it("shows nothing for a plan that isn't paying, which has no code", async () => {
    await render({ code: null, sharePercent: 20 });

    expect(api.send).toHaveBeenCalled();
    expect(text("keykeeper-referral")).toEqual([]);
  });

  it("shows nothing when the server says it isn't theirs (404)", async () => {
    await render(new ErrorResponse({ message: "Not found" }, 404));

    expect(api.send).toHaveBeenCalledWith("GET", "/keykeeper/referral-code", null, true, true);
    expect(text("keykeeper-referral")).toEqual([]);
  });

  it("doesn't ask where the plan says the person doesn't manage it", async () => {
    await render({ code: "ABCD2345", sharePercent: 20 }, plan({ canManage: false }));

    expect(api.send).not.toHaveBeenCalled();
    expect(text("keykeeper-referral")).toEqual([]);
  });
});

describe("a referral code's answer and link", () => {
  it("reads the code and the share, and nothing it doesn't understand", () => {
    expect(referralCodeFrom({ code: "ABCD2345", sharePercent: 20 })).toEqual({
      code: "ABCD2345",
      sharePercent: 20,
    });
    expect(referralCodeFrom({ code: "ABCD2345" })).toEqual({ code: "ABCD2345", sharePercent: 0 });
    expect(referralCodeFrom({ code: null, sharePercent: 20 })).toBeNull();
    expect(referralCodeFrom({ code: "<b>hi</b>", sharePercent: 20 })).toBeNull();
    expect(referralCodeFrom(null)).toBeNull();
  });

  it("links to the vault's own sign-up page", () => {
    expect(referralLink("https://vault.example.com/", "ABCD2345")).toBe(
      "https://vault.example.com/#/signup?code=ABCD2345",
    );
    expect(referralLink("https://example.com/vault/#/settings/plan", "ABCD2345")).toBe(
      "https://example.com/vault/#/signup?code=ABCD2345",
    );
  });
});
