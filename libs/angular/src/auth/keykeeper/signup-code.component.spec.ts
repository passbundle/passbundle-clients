import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, Params } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { ClientType } from "@bitwarden/common/enums";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";

import { KeykeeperSignupCodeComponent } from "./signup-code.component";

/** The server's refusal of a code (400), with its sentence. */
function refusal(message: string) {
  return new ErrorResponse({ message, validationErrors: { "": [message] }, object: "error" }, 400);
}

type CheckAnswer = { kind: string; perk?: string; code: string };

describe("KeykeeperSignupCodeComponent", () => {
  let fixture: ComponentFixture<KeykeeperSignupCodeComponent>;
  let api: MockProxy<ApiService>;

  const el = () => fixture.nativeElement as HTMLElement;
  const link = () =>
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-signup-code-link"]');
  const field = () => el().querySelector<HTMLInputElement>('[data-testid="keykeeper-signup-code"]');
  const said = () => el().querySelector<HTMLElement>('[data-testid="keykeeper-signup-code-said"]');
  const saidText = () => said()?.textContent?.replace(/\s+/g, " ").trim();
  const codeToCarry = () => fixture.componentInstance.codeToCarry();

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /**
   * The field on the sign-up page, opened at `params`. `answer` sets the
   * server's answers before the page opens, since a link's code is checked
   * at once.
   */
  async function render(
    params: Params = {},
    clientType: ClientType = ClientType.Web,
    answer?: (api: MockProxy<ApiService>) => void,
  ) {
    api = mock<ApiService>();
    answer?.(api);
    await TestBed.configureTestingModule({
      imports: [KeykeeperSignupCodeComponent],
      providers: [
        { provide: ApiService, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject(params) } },
        { provide: PlatformUtilsService, useValue: { getClientType: () => clientType } },
        {
          provide: I18nService,
          useValue: {
            t: (key: string, ...values: string[]) =>
              key.startsWith("keykeeper") ? translate(key, ...values) : key,
          },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperSignupCodeComponent);
    await settle();
  }

  async function unfold() {
    link()!.click();
    await settle();
  }

  /** Types a code, without leaving the field. */
  function type(code: string) {
    const input = field()!;
    input.value = code;
    input.dispatchEvent(new Event("input"));
  }

  /** Types a code and leaves the field. */
  async function enter(code: string) {
    type(code);
    field()!.dispatchEvent(new Event("blur"));
    await settle();
  }

  it("is folded under a small link by default, and asks nothing", async () => {
    await render();

    expect(link()?.textContent?.trim()).toBe("Have an invite or referral code?");
    expect(field()).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: false });
  });

  it("opens one optional field when the link is pressed", async () => {
    await render();

    await unfold();

    expect(link()).toBeNull();
    expect(field()).not.toBeNull();
    expect(el().textContent).toContain("Invite or referral code");
    expect(said()).toBeNull();
    // Opened and left empty, it carries nothing.
    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: false });
    expect(api.send).not.toHaveBeenCalled();
  });

  it("opens already filled in from a link with ?code=, and checks it", async () => {
    await render({ code: "FAMILY" }, ClientType.Web, (a) =>
      a.send.mockResolvedValue({ kind: "perk", perk: "families", code: "FAMILY" }),
    );

    expect(link()).toBeNull();
    expect(field()?.value).toBe("FAMILY");
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/codes/check",
      { code: "FAMILY" },
      false,
      true,
    );
    expect(saidText()).toBe("This code gives you Families, free for life.");
    await expect(codeToCarry()).resolves.toEqual({ code: "FAMILY", stop: false });
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it.each<[CheckAnswer, string]>([
    [
      { kind: "perk", perk: "premium", code: "FOUNDERS" },
      "This code gives you Premium, free for life.",
    ],
    [
      { kind: "perk", perk: "families", code: "FAMILY" },
      "This code gives you Families, free for life.",
    ],
    [{ kind: "perk", perk: "priceLock", code: "LOCKED" }, "This code locks your price for life."],
    [{ kind: "referral", code: "ABCD2345" }, "We'll note who referred you."],
  ])("says what the code gives when the person leaves the field: %j", async (answer, sentence) => {
    await render({}, ClientType.Web, (a) => a.send.mockResolvedValue(answer));
    await unfold();

    await enter("  some-code ");

    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/codes/check",
      { code: "some-code" },
      false,
      true,
    );
    expect(saidText()).toBe(sentence);
    expect(said()?.getAttribute("data-kind")).toBe("accepted");
    // What's carried to the last step is the server's own spelling of the code.
    await expect(codeToCarry()).resolves.toEqual({ code: answer.code, stop: false });
    // The same text is asked about once.
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    "That code isn't valid.",
    "That code has been used up.",
    "That code has been turned off.",
  ])("says the server's refusal under the field, and carries no code: %s", async (sentence) => {
    await render({}, ClientType.Web, (a) => a.send.mockRejectedValue(refusal(sentence)));
    await unfold();

    await enter("NOPE");

    expect(saidText()).toBe(sentence);
    expect(said()?.getAttribute("role")).toBe("alert");
    expect(said()?.getAttribute("data-kind")).toBe("refused");
    // Seen already, so Continue goes on and the account is made without it.
    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: false });
  });

  it("holds Continue once for a code refused only as it's pressed, so the person sees why", async () => {
    await render({}, ClientType.Web, (a) =>
      a.send.mockRejectedValue(refusal("That code isn't valid.")),
    );
    await unfold();
    type("NOPE");

    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: true });
    await settle();
    expect(saidText()).toBe("That code isn't valid.");

    // Pressed again: the account is made without it.
    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: false });
  });

  it("checks a code typed in when Continue is pressed, and carries one the server accepts", async () => {
    await render({}, ClientType.Web, (a) =>
      a.send.mockResolvedValue({ kind: "referral", code: "ABCD2345" }),
    );
    await unfold();
    type("abcd2345");

    await expect(codeToCarry()).resolves.toEqual({ code: "ABCD2345", stop: false });
    expect(api.send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/codes/check",
      { code: "abcd2345" },
      false,
      true,
    );
  });

  it("carries a code it couldn't check, for the server to redeem or refuse, and says why", async () => {
    await render({}, ClientType.Web, (a) => a.send.mockRejectedValue(new ErrorResponse(null, 429)));
    await unfold();

    await enter("FAMILY");

    expect(saidText()).toBe(
      "That was tried too many times in a short while. Wait a minute, then try again.",
    );
    expect(said()?.getAttribute("data-kind")).toBe("unchecked");
    await expect(codeToCarry()).resolves.toEqual({ code: "FAMILY", stop: false });
  });

  it("takes away what it said when the code changes, and carries nothing for an empty field", async () => {
    await render({}, ClientType.Web, (a) =>
      a.send.mockRejectedValue(refusal("That code isn't valid.")),
    );
    await unfold();
    await enter("NOPE");
    expect(said()).not.toBeNull();

    await enter("");

    expect(said()).toBeNull();
    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: false });
  });

  it("isn't there outside the web vault, even with ?code=", async () => {
    await render({ code: "FAMILY" }, ClientType.Browser);

    expect(link()).toBeNull();
    expect(field()).toBeNull();
    expect(api.send).not.toHaveBeenCalled();
    await expect(codeToCarry()).resolves.toEqual({ code: null, stop: false });
  });
});
