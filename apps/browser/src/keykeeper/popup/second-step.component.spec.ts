// Keykeeper: tests for the browser extension's `/keykeeper/second-step` popup
// page (DESIGN.md, "Two-step login at sign-up (D47.2)").

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { firstValueFrom, of, Subject } from "rxjs";

import { KEYKEEPER_SECOND_STEP_SKIPPED_AT } from "@bitwarden/admin-console/common";
import {
  KeykeeperSecondStepSkipChoice,
  KeykeeperSecondStepSkipDialogComponent,
  KeykeeperSecondStepSkipDialogData,
} from "@bitwarden/angular/auth/keykeeper/second-step-skip/second-step-skip-dialog.component";
import { KeykeeperSecondStepHandoff } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogConfig, DialogService } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import * as brandMessages from "../../../../../brand/messages.en.json";
import { BrowserApi } from "../../platform/browser/browser-api";

import { KeykeeperSecondStepComponent } from "./second-step.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

const USER_ID = "00000000-0000-0000-0000-000000000002" as UserId;

describe("KeykeeperSecondStepComponent (browser extension popup)", () => {
  let fixture: ComponentFixture<KeykeeperSecondStepComponent>;
  let router: MockProxy<Router>;
  let apiService: MockProxy<ApiService>;
  let dialogService: MockProxy<DialogService>;
  let handoff: KeykeeperSecondStepHandoff;
  let stateProvider: FakeStateProvider;
  let lastSkipDialogBody: string | null;
  let skipDialogClosed$: Subject<KeykeeperSecondStepSkipChoice | string | undefined>;

  const el = () => fixture.nativeElement as HTMLElement;

  async function mount(
    serverConfig: { sendsEmail: boolean; newDeviceCheck: boolean } = {
      sendsEmail: true,
      newDeviceCheck: true,
    },
    strict = false,
  ) {
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    apiService = mock<ApiService>();
    apiService.send.mockResolvedValue({ keykeeper: serverConfig });
    dialogService = mock<DialogService>();

    lastSkipDialogBody = null;
    skipDialogClosed$ = new Subject<KeykeeperSecondStepSkipChoice | string | undefined>();
    dialogService.open.mockImplementation((component: unknown, config?: unknown) => {
      if (component === KeykeeperSecondStepSkipDialogComponent) {
        const typedConfig = config as DialogConfig<KeykeeperSecondStepSkipDialogData>;
        lastSkipDialogBody = typedConfig.data?.body ?? null;
        return { closed: skipDialogClosed$.asObservable() } as never;
      }
      return { closed: of(undefined) } as never;
    });

    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);

    await TestBed.configureTestingModule({
      imports: [KeykeeperSecondStepComponent],
      providers: [
        KeykeeperSecondStepHandoff,
        { provide: Router, useValue: router },
        { provide: ApiService, useValue: apiService },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        { provide: DialogService, useValue: dialogService },
        { provide: I18nService, useValue: { t: translate } },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: of({
              getWebVaultUrl: () => "https://vault.example.test",
            } as unknown as Environment),
          },
        },
      ],
    }).compileComponents();

    handoff = TestBed.inject(KeykeeperSecondStepHandoff);
    handoff.set({ userId: USER_ID, masterPasswordHash: null, strict });

    fixture = TestBed.createComponent(KeykeeperSecondStepComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("opens the web vault's /#/keykeeper/second-step page in a new tab and moves on to the vault", async () => {
    const createNewTab = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(undefined as any);
    await mount();

    expect(el().querySelector('[data-testid="popup-second-step-title"]')?.textContent?.trim()).toBe(
      "Add a second step",
    );
    expect(
      el().querySelector('[data-testid="popup-second-step-subtitle"]')?.textContent?.trim(),
    ).toBe("Then a stolen master password isn't enough to sign in.");

    const openButton = el().querySelector<HTMLButtonElement>(
      '[data-testid="popup-second-step-open-web-vault"]',
    )!;
    expect(openButton.textContent?.trim()).toBe("Set it up in the web vault");
    openButton.click();
    await fixture.whenStable();

    expect(createNewTab).toHaveBeenCalledWith("https://vault.example.test/#/keykeeper/second-step");
    expect(handoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it.each([
    [
      "both email and new-device check on",
      { sendsEmail: true, newDeviceCheck: true },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email. If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "new-device check off",
      { sendsEmail: true, newDeviceCheck: false },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. If they also get into your email, your recovery code would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "without email",
      { sendsEmail: false, newDeviceCheck: true },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device: at once if none of your devices can approve it, or after 24 hours if you don't answer. Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "without email and check off",
      { sendsEmail: false, newDeviceCheck: false },
      false,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device with it alone. Your recovery code alone would get them into your vault after 3 days, unless you cancel it from one of your devices. You can add a second step any time in Settings.",
    ],
    [
      "with Strict chosen",
      { sendsEmail: true, newDeviceCheck: true },
      true,
      "Without a second step, someone who gets your master password (from a fake sign-in page, say, or a password you reused somewhere) can sign in on a new device once they get past a check by email. You can add a second step any time in Settings.",
    ],
  ])(
    "asks before skipping with the same server texts (%s)",
    async (_, config, strict, expected) => {
      await mount(config, strict);

      el().querySelector<HTMLButtonElement>('[data-testid="popup-second-step-skip"]')!.click();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(lastSkipDialogBody).toBe(expected);
      expect(lastSkipDialogBody).not.toMatch(/helper/i);

      skipDialogClosed$.next(KeykeeperSecondStepSkipChoice.SetItUp);
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(router.navigate).not.toHaveBeenCalled();

      el().querySelector<HTMLButtonElement>('[data-testid="popup-second-step-skip"]')!.click();
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));
      skipDialogClosed$.next(KeykeeperSecondStepSkipChoice.SkipForNow);
      await fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve, 0));

      const savedTime = await firstValueFrom(
        stateProvider.getUser(USER_ID, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
      );
      expect(typeof savedTime).toBe("number");
      expect(handoff.get()).toBeNull();
      expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
    },
  );
});
