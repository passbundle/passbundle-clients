import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of, ReplaySubject } from "rxjs";

import {
  EnvironmentService,
  Region,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DefaultServerSettingsService } from "@bitwarden/common/platform/services/default-server-settings.service";

import { BrowserApi } from "../../platform/browser/browser-api";

import { KeykeeperLoginSecondaryContentComponent } from "./login-secondary-content.component";

describe("KeykeeperLoginSecondaryContentComponent", () => {
  let fixture: ComponentFixture<KeykeeperLoginSecondaryContentComponent>;
  let registrationDisabled$: ReplaySubject<boolean>;

  const el = () => fixture.nativeElement as HTMLElement;
  const createAccount = () => el().querySelector('[data-testid="login-create-account-link"]');
  const closed = () => el().querySelector('[data-testid="keykeeper-new-accounts-closed"]');

  beforeEach(async () => {
    registrationDisabled$ = new ReplaySubject<boolean>(1);
    await TestBed.configureTestingModule({
      imports: [KeykeeperLoginSecondaryContentComponent],
      providers: [
        provideRouter([]),
        {
          provide: DefaultServerSettingsService,
          useValue: { isUserRegistrationDisabled$: registrationDisabled$ },
        },
        {
          provide: EnvironmentService,
          useValue: { globalEnvironment$: of({ getRegion: () => Region.SelfHosted }) },
        },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperLoginSecondaryContentComponent);
    fixture.detectChanges();
  });

  it("shows nothing until the server's settings are in", () => {
    expect(el().textContent?.trim()).toBe("");
    expect(createAccount()).toBeNull();
  });

  it("offers Create account on a server that takes new accounts", () => {
    registrationDisabled$.next(false);
    fixture.detectChanges();

    expect(el().querySelector('[data-testid="keykeeper-new-here"]')?.textContent).toContain(
      "keykeeperNewHere",
    );
    expect(createAccount()?.getAttribute("href")).toBe("/signup");
    expect(closed()).toBeNull();
  });

  it("says the server isn't taking new accounts, with no Create account link, on one that doesn't", () => {
    registrationDisabled$.next(true);
    fixture.detectChanges();

    expect(createAccount()).toBeNull();
    expect(closed()?.textContent).toContain("keykeeperNewAccountsOwnServer");
  });

  it("follows the server when it changes", () => {
    registrationDisabled$.next(true);
    fixture.detectChanges();
    registrationDisabled$.next(false);
    fixture.detectChanges();

    expect(closed()).toBeNull();
    expect(createAccount()).not.toBeNull();
  });
});

// Keykeeper: on a computer the install command set up, the sign-in page says
// first to open the invitation the company emailed, then offers setting up
// with a work email (DESIGN.md, "Joining without typing or clicking (D60)").
describe("KeykeeperLoginSecondaryContentComponent on a computer the install command set up", () => {
  const setUp = async (start: object | null) => {
    jest
      .spyOn(BrowserApi, "sendMessageWithResponse")
      .mockResolvedValue({ result: start } as never);
    await TestBed.configureTestingModule({
      imports: [KeykeeperLoginSecondaryContentComponent],
      providers: [
        provideRouter([]),
        {
          provide: DefaultServerSettingsService,
          useValue: { isUserRegistrationDisabled$: of(false) },
        },
        {
          provide: EnvironmentService,
          useValue: { globalEnvironment$: of({ getRegion: () => Region.SelfHosted }) },
        },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(KeykeeperLoginSecondaryContentComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  afterEach(() => jest.restoreAllMocks());

  it("says to open the invitation first, then offers the code's set-up", async () => {
    const el = await setUp({ organizationName: "Acme", domains: ["acme.example"], codes: true });
    expect(BrowserApi.sendMessageWithResponse).toHaveBeenCalledWith("keykeeper.workSetup", {
      step: "start",
    });
    expect(
      el.querySelector('[data-testid="keykeeper-install-invitation"]')?.textContent?.trim(),
    ).toBe("Open the invitation Acme emailed you.");
    const setUpLink = el.querySelector('[data-testid="keykeeper-install-set-up"]');
    expect(setUpLink?.textContent?.trim()).toBe("No invitation? Set up with your work email");
    expect(setUpLink?.getAttribute("href")).toBe("/keykeeper-setup");
  });

  it("says nothing of it on a computer without the command", async () => {
    const el = await setUp(null);
    expect(el.querySelector('[data-testid="keykeeper-install-first"]')).toBeNull();
  });
});
