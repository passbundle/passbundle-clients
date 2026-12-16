import { CUSTOM_ELEMENTS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, Params, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountApiService } from "@bitwarden/common/auth/abstractions/account-api.service";
import { rememberSignupCode, signupCodeFor } from "@bitwarden/common/auth/keykeeper/signup-code";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { ClientType } from "@bitwarden/common/enums";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import {
  EnvironmentService,
  Region,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { DefaultServerSettingsService } from "@bitwarden/common/platform/services/default-server-settings.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { AnonLayoutWrapperDataService } from "@bitwarden/components";

import { LoginEmailService } from "../../../common";
import { RegistrationEnvSelectorComponent } from "../registration-env-selector/registration-env-selector.component";

import { RegistrationStartComponent } from "./registration-start.component";

const EMAIL = "pat@example.com";

/** The server's refusal of a code (400), with its sentence. */
function refusal(message: string) {
  return new ErrorResponse({ message, validationErrors: { "": [message] }, object: "error" }, 400);
}

// Keykeeper: the invite or referral code on the web vault's sign-up page
// (DESIGN.md, "Perks, referral codes and the price lock"): checked, kept for
// the last step for the address it was given with, and never in the way of
// making the account.
describe("RegistrationStartComponent, with an invite or referral code", () => {
  let fixture: ComponentFixture<RegistrationStartComponent>;
  let api: MockProxy<ApiService>;
  let registerSendVerificationEmail: jest.Mock;
  let navigate: jest.Mock;

  const component = () => fixture.componentInstance;
  const el = () => fixture.nativeElement as HTMLElement;
  const codeLink = () =>
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-signup-code-link"]');
  const codeField = () =>
    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-signup-code"]');
  const codeSaid = () =>
    el()
      .querySelector('[data-testid="keykeeper-signup-code-said"]')
      ?.textContent?.replace(/\s+/g, " ")
      .trim();

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** The sign-up page at `params`, on a server that takes new accounts. */
  async function render(params: Params = {}, answer?: (api: MockProxy<ApiService>) => void) {
    api = mock<ApiService>();
    answer?.(api);
    registerSendVerificationEmail = jest.fn().mockResolvedValue("a-token");
    navigate = jest.fn().mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [RegistrationStartComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject(params) } },
        { provide: Router, useValue: { navigate } },
        { provide: AccountApiService, useValue: { registerSendVerificationEmail } },
        { provide: ApiService, useValue: api },
        {
          provide: DefaultServerSettingsService,
          useValue: { isUserRegistrationDisabled$: of(false) },
        },
        {
          provide: EnvironmentService,
          useValue: { globalEnvironment$: of({ getRegion: () => Region.SelfHosted }) },
        },
        {
          provide: PlatformUtilsService,
          useValue: { isSelfHost: () => true, getClientType: () => ClientType.Web },
        },
        {
          provide: LoginEmailService,
          useValue: { loginEmail$: new BehaviorSubject<string | null>(null) },
        },
        {
          provide: AnonLayoutWrapperDataService,
          useValue: { setAnonLayoutWrapperData: jest.fn(), resetToCachedRouteData: jest.fn() },
        },
        { provide: OrganizationInviteService, useValue: { getOpenOrgInvite: async () => null } },
        {
          provide: I18nService,
          useValue: {
            t: (key: string, ...values: string[]) =>
              key.startsWith("keykeeper") ? translate(key, ...values) : key,
          },
        },
        { provide: ValidationService, useValue: mock<ValidationService>() },
        { provide: LogService, useValue: mock<LogService>() },
      ],
    })
      // The server menu has its own needs and nothing to do with these cases.
      .overrideComponent(RegistrationStartComponent, {
        remove: { imports: [RegistrationEnvSelectorComponent] },
        add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(RegistrationStartComponent);
    await settle();
  }

  /** Opens the code field and types a code, leaving the field when `leave` says. */
  async function giveCode(code: string, leave: boolean) {
    codeLink()!.click();
    await settle();
    const input = codeField()!;
    input.value = code;
    input.dispatchEvent(new Event("input"));
    if (leave) {
      input.dispatchEvent(new Event("blur"));
    }
    await settle();
  }

  /** Fills in the address and presses Continue. */
  async function signUp() {
    component().formGroup.patchValue({ email: EMAIL });
    await component().submit();
    await settle();
  }

  beforeEach(() => {
    localStorage.clear();
  });

  it("has the code folded under its link, under the form's fields", async () => {
    await render();

    expect(el().querySelector("form")).not.toBeNull();
    expect(codeLink()?.textContent?.trim()).toBe("Have an invite or referral code?");
    expect(codeField()).toBeNull();
  });

  it("keeps a code the server accepted for the last step, for the address given", async () => {
    await render({}, (a) =>
      a.send.mockResolvedValue({ kind: "perk", perk: "families", code: "FAMILY" }),
    );
    await giveCode("family", true);
    expect(codeSaid()).toBe("This code gives you Families, free for life.");

    await signUp();

    expect(registerSendVerificationEmail).toHaveBeenCalledTimes(1);
    expect(signupCodeFor(EMAIL)).toBe("FAMILY");
    expect(navigate).toHaveBeenCalledWith(["/finish-signup"], {
      queryParams: { token: "a-token", email: EMAIL },
    });
  });

  it("keeps a code from a link with ?code=", async () => {
    await render({ code: "ABCD2345" }, (a) =>
      a.send.mockResolvedValue({ kind: "referral", code: "ABCD2345" }),
    );
    expect(codeField()?.value).toBe("ABCD2345");
    expect(codeSaid()).toBe("We'll note who referred you.");

    await signUp();

    expect(signupCodeFor(EMAIL)).toBe("ABCD2345");
  });

  it("makes the account without a code the server refused, and keeps none", async () => {
    await render({}, (a) => a.send.mockRejectedValue(refusal("That code has been used up.")));
    await giveCode("FAMILY", true);
    expect(codeSaid()).toBe("That code has been used up.");

    await signUp();

    expect(registerSendVerificationEmail).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(["/finish-signup"], {
      queryParams: { token: "a-token", email: EMAIL },
    });
    expect(signupCodeFor(EMAIL)).toBeNull();
  });

  it("holds Continue once for a code refused only as it's pressed, then makes the account without it", async () => {
    await render({}, (a) => a.send.mockRejectedValue(refusal("That code isn't valid.")));
    await giveCode("NOPE", false);

    await signUp();

    expect(registerSendVerificationEmail).not.toHaveBeenCalled();
    expect(codeSaid()).toBe("That code isn't valid.");

    await signUp();

    expect(registerSendVerificationEmail).toHaveBeenCalledTimes(1);
    expect(signupCodeFor(EMAIL)).toBeNull();
  });

  it("forgets a code kept before when none is given this time", async () => {
    rememberSignupCode(EMAIL, "FAMILY");
    await render();

    await signUp();

    expect(registerSendVerificationEmail).toHaveBeenCalledTimes(1);
    expect(api.send).not.toHaveBeenCalled();
    expect(signupCodeFor(EMAIL)).toBeNull();
  });
});
