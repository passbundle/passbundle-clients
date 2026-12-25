import { ComponentFixture, TestBed } from "@angular/core/testing";
import { firstValueFrom, of } from "rxjs";

import {
  KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS,
  KEYKEEPER_SECOND_STEP_SKIPPED_AT,
  rememberSecondStepSkip,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { StateProvider } from "@bitwarden/state";

import { BrowserApi } from "../../platform/browser/browser-api";

import { KeykeeperTwoStepNudgeComponent } from "./two-step-nudge.component";

const USER_ID = "00000000-0000-0000-0000-000000000002" as UserId;

describe("the popup's nudge about two-step login", () => {
  let fixture: ComponentFixture<KeykeeperTwoStepNudgeComponent>;
  let send: jest.Mock;
  let stateProvider: FakeStateProvider;

  const el = () => fixture.nativeElement as HTMLElement;
  const callout = () => el().querySelector('[data-testid="two-step-nudge"]');
  const button = (name: string) =>
    Array.from(callout()?.querySelectorAll("button") ?? []).find(
      (b) => b.textContent?.trim() === name,
    );

  /** The popup's vault, with the server answering `GET /keykeeper/two-step-nudge` with `answer`. */
  async function show(
    answer: unknown,
    skipOptions?: {
      skippedAt: number | null;
      sendsEmail?: boolean;
      newDeviceCheck?: boolean;
    },
  ) {
    send = jest.fn(async (method: string, path: string) => {
      if (method === "GET" && path === "/config") {
        return {
          keykeeper: {
            sendsEmail: skipOptions?.sendsEmail ?? true,
            newDeviceCheck: skipOptions?.newDeviceCheck ?? true,
          },
        };
      }
      return method === "GET" ? answer : null;
    });
    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);
    if (skipOptions?.skippedAt != null) {
      await rememberSecondStepSkip(stateProvider, USER_ID, skipOptions.skippedAt);
    }

    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepNudgeComponent],
      providers: [
        { provide: ApiService, useValue: { send } },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: of({ getWebVaultUrl: () => "https://vault.example.test" }),
          },
        },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("asks someone with no two-step login to add it, and Set it up opens the web vault's two-step settings", async () => {
    const opened = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(undefined as any);
    await show({ show: true, nudge: "setUp" });
    expect(callout()?.textContent).toContain("Add two-step login");
    expect(callout()?.textContent).toContain("Your password is all that protects your account.");
    button("Set it up")!.click();
    await fixture.whenStable();
    expect(opened).toHaveBeenCalledWith(
      "https://vault.example.test/#/settings/security/two-factor",
    );
  });

  it("asks someone with email codes alone for a stronger method, and Not now hides it on the server", async () => {
    await show({ show: false, nudge: "stronger" });
    expect(callout()?.textContent).toContain("Add a stronger second step");
    expect(callout()?.textContent).toContain(
      "Codes by email are only as safe as your email account. An authenticator app or a security key is safer.",
    );
    button("Not now")!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(callout()).toBeNull();
    expect(fixture.componentInstance.showing()).toBe(false);
    expect(send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/two-step-nudge/dismiss",
      null,
      true,
      true,
    );
  });

  it("shows the first nudge for an older server's show, and nothing when it says neither", async () => {
    await show({ show: true });
    expect(callout()?.textContent).toContain("Add two-step login");
    // What the notice after it waits for (vault.component's noticeTurn).
    expect(fixture.componentInstance.showing()).toBe(true);
    TestBed.resetTestingModule();
    await show({ show: false, nudge: null });
    expect(callout()).toBeNull();
    expect(fixture.componentInstance.showing()).toBe(false);
    expect(
      TestBed.createComponent(KeykeeperTwoStepNudgeComponent).componentInstance.showing(),
    ).toBeNull();
  });

  it("shows the usual nudge before 7 days after skipping, and nothing once two-step login is on", async () => {
    await show(
      { show: true, nudge: "setUp" },
      { skippedAt: Date.now() - KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS + 60_000 },
    );
    expect(callout()).not.toBeNull();

    TestBed.resetTestingModule();
    await show(
      { show: false, nudge: null },
      { skippedAt: Date.now() - KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS - 1_000 },
    );
    expect(callout()).toBeNull();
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
    "7 days after skipping, shows the reminder line (%s), opens two-step settings on Set it up, and forgets the skip on Not now so the usual nudge follows",
    async (_, sendsEmail, newDeviceCheck, expectedText) => {
      const opened = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(undefined as any);
      await show(
        { show: true, nudge: "setUp" },
        {
          skippedAt: Date.now() - KEYKEEPER_SECOND_STEP_SKIP_WAIT_MS - 1_000,
          sendsEmail,
          newDeviceCheck,
        },
      );

      expect(callout()?.getAttribute("data-nudge")).toBe("skippedWeek");
      expect(callout()?.textContent).toContain(expectedText);

      button("Set it up")!.click();
      await fixture.whenStable();
      expect(opened).toHaveBeenCalledWith(
        "https://vault.example.test/#/settings/security/two-factor",
      );

      button("Not now")!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(callout()).toBeNull();
      expect(send).not.toHaveBeenCalledWith(
        "POST",
        "/keykeeper/two-step-nudge/dismiss",
        null,
        true,
        true,
      );
      expect(
        await firstValueFrom(
          stateProvider.getUser(USER_ID, KEYKEEPER_SECOND_STEP_SKIPPED_AT).state$,
        ),
      ).toBeNull();

      // Re-opening the popup vault now shows the usual setUp nudge.
      const next = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
      next.detectChanges();
      await next.whenStable();
      next.detectChanges();
      const nextCallout = (next.nativeElement as HTMLElement).querySelector(
        '[data-testid="two-step-nudge"]',
      );
      expect(nextCallout?.getAttribute("data-nudge")).toBe("setUp");
      expect(nextCallout?.textContent).toContain("Add two-step login");
    },
  );
});

// Keykeeper: the second step's check-up, in the nudge's place while it's due
// (DESIGN.md, "The check-up, a week later").
describe("the popup's check-up of the second step, in the nudge's place", () => {
  let fixture: ComponentFixture<KeykeeperTwoStepNudgeComponent>;
  let send: jest.Mock;

  const el = () => fixture.nativeElement as HTMLElement;

  async function show(checkup: unknown) {
    send = jest.fn(async (method: string, path: string) => {
      if (path === "/keykeeper/two-step-checkup") {
        return checkup;
      }
      if (path === "/config") {
        return { keykeeper: { sendsEmail: true, newDeviceCheck: true } };
      }
      return method === "GET" ? { show: true, nudge: "setUp" } : null;
    });
    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    await TestBed.configureTestingModule({
      imports: [KeykeeperTwoStepNudgeComponent],
      providers: [
        { provide: ApiService, useValue: { send } },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: new FakeStateProvider(accounts) },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: of({ getWebVaultUrl: () => "https://vault.example.test" }),
          },
        },
        { provide: I18nService, useValue: { t: (key: string) => key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperTwoStepNudgeComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => TestBed.resetTestingModule());

  it("shows the check-up while it's due, and never the nudge with it", async () => {
    await show({ due: true, providers: [0], object: "keykeeperTwoStepCheckup" });
    expect(el().querySelector('[data-testid="two-step-checkup"]')).not.toBeNull();
    expect(el().querySelector('[data-testid="two-step-nudge"]')).toBeNull();
    expect(send).not.toHaveBeenCalledWith("GET", "/keykeeper/two-step-nudge", null, true, true);
  });

  it("shows the nudge as before when the check-up isn't due", async () => {
    await show({ due: false, providers: [0], object: "keykeeperTwoStepCheckup" });
    expect(el().querySelector('[data-testid="two-step-checkup"]')).toBeNull();
    expect(el().querySelector('[data-testid="two-step-nudge"]')).not.toBeNull();
  });
});
