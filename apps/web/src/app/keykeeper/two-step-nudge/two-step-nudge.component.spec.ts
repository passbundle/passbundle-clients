import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { firstValueFrom } from "rxjs";

import {
  KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS,
  KEYKEEPER_SECOND_STEP_SKIPPED_AT,
  rememberSecondStepSkip,
  TwoStepNudgeKind,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { I18nMockService } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import { KeykeeperMspApiService } from "../msp/msp-api.service";

import { KeykeeperTwoStepNudgeComponent } from "./two-step-nudge.component";

const USER_ID = "00000000-0000-0000-0000-000000000001" as UserId;

describe("the vault page's nudge about two-step login", () => {
  let fixture: ComponentFixture<KeykeeperTwoStepNudgeComponent>;
  let dismissed: jest.Mock;
  let stateProvider: FakeStateProvider;

  const el = () => fixture.nativeElement as HTMLElement;
  const banner = () => el().querySelector('[data-testid="two-step-nudge"]');

  async function show(
    nudge: TwoStepNudgeKind | null,
    skipOptions?: {
      skippedAt: number | null;
      sendsEmail?: boolean;
      newDeviceCheck?: boolean;
    },
  ) {
    dismissed = jest.fn(async () => {});
    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);
    if (skipOptions?.skippedAt != null) {
      await rememberSecondStepSkip(stateProvider, USER_ID, skipOptions.skippedAt);
    }

    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepNudgeComponent],
      providers: [
        provideRouter([]),
        {
          provide: KeykeeperMspApiService,
          useValue: { twoStepNudge: async () => nudge, dismissTwoStepNudge: dismissed },
        },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        {
          provide: ApiService,
          useValue: {
            send: jest.fn(async () => ({
              keykeeper: {
                sendsEmail: skipOptions?.sendsEmail ?? true,
                newDeviceCheck: skipOptions?.newDeviceCheck ?? true,
              },
            })),
          },
        },
        { provide: I18nService, useFactory: () => new I18nMockService({ close: "Close" }) },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => TestBed.resetTestingModule());

  it("asks someone with no two-step login to set it up, and Not now hides it", async () => {
    await show("setUp");
    expect(banner()?.textContent).toContain(
      "Your password is all that protects your account. Add a second step, such as an authenticator app, so a stolen password isn't enough.",
    );
    expect(banner()?.getAttribute("data-nudge")).toBe("setUp");
    const setUp = banner()?.querySelector("a");
    expect(setUp?.textContent?.trim()).toBe("Set it up");
    expect(setUp?.getAttribute("href")).toBe("/settings/security/two-factor");

    const notNow = Array.from(banner()!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Not now",
    );
    notNow!.click();
    fixture.detectChanges();
    expect(banner()).toBeNull();
    expect(dismissed).toHaveBeenCalledTimes(1);
  });

  it("asks someone with email codes alone for a stronger method, with the same Set it up", async () => {
    await show("stronger");
    expect(banner()?.textContent).toContain(
      "Codes by email are only as safe as your email account. An authenticator app or a security key is safer.",
    );
    expect(banner()?.textContent).not.toContain("Your password is all that protects your account");
    expect(banner()?.querySelector("a")?.getAttribute("href")).toBe(
      "/settings/security/two-factor",
    );
  });

  it("shows nothing when the server says no", async () => {
    await show(null);
    expect(banner()).toBeNull();
  });

  it("shows the usual nudge before 7 days after skipping, and nothing once two-step login is on", async () => {
    await show("setUp", { skippedAt: Date.now() - KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS + 60_000 });
    expect(banner()?.getAttribute("data-nudge")).toBe("setUp");

    TestBed.resetTestingModule();
    await show(null, { skippedAt: Date.now() - KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS - 1_000 });
    expect(banner()).toBeNull();
  });

  it.each([
    [
      "email and new-device check on",
      true,
      true,
      "Without a second step, your master password and a check by email are enough to sign in on a new device.",
    ],
    [
      "new-device check off",
      true,
      false,
      "Without a second step, your master password alone is enough to sign in on a new device.",
    ],
    [
      "without email and check on",
      false,
      true,
      "Without a second step, your master password alone can be enough to sign in on a new device.",
    ],
  ])(
    "7 days after skipping, shows the reminder line (%s), forgets the skip on Not now, and lets the usual nudge follow",
    async (_, sendsEmail, newDeviceCheck, expectedText) => {
      await show("setUp", {
        skippedAt: Date.now() - KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS - 1_000,
        sendsEmail,
        newDeviceCheck,
      });

      expect(banner()?.getAttribute("data-nudge")).toBe("skippedWeek");
      expect(banner()?.textContent).toContain(expectedText);
      expect(banner()?.querySelector("a")?.getAttribute("href")).toBe(
        "/settings/security/two-factor",
      );

      const notNow = Array.from(banner()!.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Not now",
      )!;
      notNow.click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(banner()).toBeNull();
      expect(dismissed).not.toHaveBeenCalled();
      expect(
        await firstValueFrom(
          stateProvider.getUser(USER_ID, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
        ),
      ).toBeNull();

      // Re-opening the vault now shows the usual setUp nudge.
      const next = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
      next.detectChanges();
      await next.whenStable();
      next.detectChanges();
      const nextBanner = (next.nativeElement as HTMLElement).querySelector(
        '[data-testid="two-step-nudge"]',
      );
      expect(nextBanner?.getAttribute("data-nudge")).toBe("setUp");
      expect(nextBanner?.textContent).toContain("Your password is all that protects your account.");
    },
  );
});
