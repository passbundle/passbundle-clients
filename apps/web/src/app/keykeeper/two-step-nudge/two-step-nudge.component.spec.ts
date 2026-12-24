import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { firstValueFrom } from "rxjs";

import {
  KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS,
  KEYKEEPER_SECOND_STEP_SKIPPED_AT,
  KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT,
  KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS,
  rememberSecondStepSkip,
  TwoStepNudgeKind,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService, I18nMockService } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import * as brandMessages from "../../../../../../brand/messages.en.json";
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

// Keykeeper: the second step's check-up, in the nudge's place while it's due
// (DESIGN.md, "The check-up, a week later").
describe("the vault page's check-up of the second step", () => {
  const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
  let fixture: ComponentFixture<KeykeeperTwoStepNudgeComponent>;
  let stateProvider: FakeStateProvider;
  let nudgeAsked: jest.Mock;
  let checkup: unknown;

  const el = () => fixture.nativeElement as HTMLElement;
  const line = () => el().querySelector('[data-testid="two-step-checkup"]');
  const nudge = () => el().querySelector('[data-testid="two-step-nudge"]');
  const click = (id: string) =>
    el().querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click();

  async function settle(on = fixture) {
    for (let i = 0; i < 3; i++) {
      on.detectChanges();
      await on.whenStable();
    }
    on.detectChanges();
  }

  async function show(answer: unknown, nudgeKind: TwoStepNudgeKind | null = "setUp") {
    checkup = answer;
    nudgeAsked = jest.fn(async () => nudgeKind);
    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);
    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepNudgeComponent],
      providers: [
        provideRouter([]),
        {
          provide: KeykeeperMspApiService,
          useValue: { twoStepNudge: nudgeAsked, dismissTwoStepNudge: jest.fn(async () => {}) },
        },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        {
          provide: ApiService,
          useValue: {
            send: jest.fn(async (_method: string, path: string) =>
              path === "/keykeeper/two-step-checkup"
                ? checkup
                : { keykeeper: { sendsEmail: true, newDeviceCheck: true } },
            ),
          },
        },
        { provide: DialogService, useValue: {} },
        { provide: I18nService, useValue: { t: (key: string) => MESSAGES[key]?.message ?? key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
    await settle();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("shows one line in the nudge's place while it's due, and never the nudge with it", async () => {
    await show({ due: true, providers: [0, 7], object: "keykeeperTwoStepCheckup" });

    expect(line()?.textContent).toContain("Check your second step still works");
    expect(line()?.textContent).toContain("Check it");
    expect(line()?.textContent).toContain("Not now");
    expect(nudge()).toBeNull();
    expect(nudgeAsked).not.toHaveBeenCalled();
  });

  it("shows the nudge as before when the check-up isn't due", async () => {
    await show({ due: false, providers: [0], object: "keykeeperTwoStepCheckup" });
    expect(line()).toBeNull();
    expect(nudge()?.getAttribute("data-nudge")).toBe("setUp");
  });

  it("Not now hides it here and asks again the next day", async () => {
    await show({ due: true, providers: [7] });

    click("two-step-checkup-not-now");
    await settle();
    expect(line()).toBeNull();
    const saidAt = await firstValueFrom(
      stateProvider.getUser(USER_ID, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT).state$,
    );
    expect(saidAt).toEqual(expect.any(Number));

    // The vault opens again the same day: no line.
    const sameDay = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
    await settle(sameDay);
    expect(
      (sameDay.nativeElement as HTMLElement).querySelector('[data-testid="two-step-checkup"]'),
    ).toBeNull();

    // A day later it asks again.
    await stateProvider
      .getUser(USER_ID, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT)
      .update(() => Date.now() - KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_MS - 1_000);
    const nextDay = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
    await settle(nextDay);
    expect(
      (nextDay.nativeElement as HTMLElement).querySelector('[data-testid="two-step-checkup"]'),
    ).not.toBeNull();
  });
});
