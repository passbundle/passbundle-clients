import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { firstValueFrom, of } from "rxjs";

import {
  KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT,
  TwoStepCheckupDue,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { StateProvider } from "@bitwarden/state";

import * as brandMessages from "../../../../../brand/messages.en.json";
import { BrowserApi } from "../../platform/browser/browser-api";

import {
  KeykeeperTwoStepCheckupComponent,
  popupCheckupProvider,
} from "./two-step-checkup.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const USER_ID = "00000000-0000-0000-0000-000000000006" as UserId;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KeykeeperTwoStepCheckupComponent],
  template: `@if (due(); as d) {
    <app-keykeeper-two-step-checkup [due]="d" (done)="done.set(done() + 1); due.set(null)" />
  }`,
})
class HostComponent {
  readonly due = signal<TwoStepCheckupDue | null>(null);
  readonly done = signal(0);
}

describe("the popup's check-up line", () => {
  let fixture: ComponentFixture<HostComponent>;
  let stateProvider: FakeStateProvider;
  let send: jest.Mock;
  let works: boolean;
  let opened: jest.SpyInstance;

  const el = () => fixture.nativeElement as HTMLElement;
  const byId = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent?.replace(/\s+/g, " ").trim();

  async function settle() {
    for (let i = 0; i < 4; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    fixture.detectChanges();
  }

  async function show(providers: number[]) {
    works = true;
    send = jest.fn(async () => ({ works, object: "keykeeperTwoStepCheckup" }));
    opened = jest.spyOn(BrowserApi, "createNewTab").mockResolvedValue(undefined as any);
    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        { provide: ApiService, useValue: { send } },
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        {
          provide: EnvironmentService,
          useValue: { environment$: of({ getWebVaultUrl: () => "https://vault.example.test/" }) },
        },
        { provide: I18nService, useValue: { t: (key: string) => MESSAGES[key]?.message ?? key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.due.set({ providers: providers as TwoStepCheckupDue["providers"] });
    await settle();
  }

  async function typeCode(code: string) {
    const input = el().querySelector<HTMLInputElement>('[data-testid="two-step-checkup-code"]')!;
    input.value = code;
    input.dispatchEvent(new Event("input"));
    byId("two-step-checkup-check")!.click();
    await settle();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("asks for the authenticator app's code here, even where there's a key too, and says It works.", async () => {
    await show([0, 7]);
    expect(text("two-step-checkup")).toContain("Check your second step still works");

    byId("two-step-checkup-check-it")!.click();
    await settle();
    expect(text("two-step-checkup")).toContain(
      "Enter the 6-digit code your authenticator app shows.",
    );
    await typeCode("123 456");

    expect(send).toHaveBeenCalledWith(
      "POST",
      "/keykeeper/two-step-checkup",
      { twoFactorProvider: 0, twoFactorToken: "123456" },
      true,
      true,
    );
    expect(text("two-step-checkup-works")).toBe("It works.");
    byId("two-step-checkup-close")!.click();
    await settle();
    expect(byId("two-step-checkup")).toBeNull();
    expect(fixture.componentInstance.done()).toBe(1);
    expect(opened).not.toHaveBeenCalled();
  });

  it("says when it didn't work, with a way to the web vault's two-step settings", async () => {
    await show([0]);
    works = false;
    byId("two-step-checkup-check-it")!.click();
    await settle();

    await typeCode("000000");

    expect(text("two-step-checkup-failed")).toContain(
      "That didn't work. Set it up again or use another way.",
    );
    byId("two-step-checkup-settings")!.click();
    await settle();
    expect(opened).toHaveBeenCalledWith(
      "https://vault.example.test/#/settings/security/two-factor",
    );
    expect(byId("two-step-checkup")).not.toBeNull();
  });

  it("opens the web vault for a security key or passkey alone, which the popup can't ask for", async () => {
    await show([7]);
    byId("two-step-checkup-check-it")!.click();
    await settle();

    expect(opened).toHaveBeenCalledWith("https://vault.example.test/#/vault");
    expect(byId("two-step-checkup-code")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("asks a YubiKey for its code", async () => {
    await show([3, 7]);
    byId("two-step-checkup-check-it")!.click();
    await settle();
    expect(text("two-step-checkup")).toContain("Put your YubiKey in and touch it.");
    await typeCode("cccccbdefghijklmnop");
    expect(send.mock.calls[0][2]).toEqual({
      twoFactorProvider: 3,
      twoFactorToken: "cccccbdefghijklmnop",
    });
  });

  it("shows the server's refusal in its words", async () => {
    await show([0]);
    send.mockRejectedValue(new ErrorResponse({ message: "Too many requests" }, 429));
    byId("two-step-checkup-check-it")!.click();
    await settle();

    await typeCode("123456");

    expect(text("two-step-checkup-error")).toBe("Too many requests");
  });

  it("Not now hides it and keeps when, for this account on this device", async () => {
    await show([0]);
    byId("two-step-checkup-not-now")!.click();
    await settle();

    expect(byId("two-step-checkup")).toBeNull();
    expect(
      await firstValueFrom(
        stateProvider.getUser(USER_ID, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT).state$,
      ),
    ).toEqual(expect.any(Number));
  });

  it("picks the authenticator app's code, then a YubiKey's, and none for a key alone", () => {
    expect(popupCheckupProvider([7, 3, 0])).toBe(0);
    expect(popupCheckupProvider([7, 3])).toBe(3);
    expect(popupCheckupProvider([7])).toBeNull();
  });
});
