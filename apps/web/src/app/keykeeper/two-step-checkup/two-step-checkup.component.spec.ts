import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { firstValueFrom } from "rxjs";

import {
  KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT,
  TwoStepCheckupDue,
} from "@bitwarden/admin-console/common";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { FakeStateProvider, mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DialogService } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import { KeykeeperTwoStepCheckupDialogComponent } from "./two-step-checkup-dialog.component";
import { KeykeeperTwoStepCheckupComponent } from "./two-step-checkup.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const USER_ID = "00000000-0000-0000-0000-000000000005" as UserId;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KeykeeperTwoStepCheckupComponent],
  template: `@if (due(); as d) {
    <app-keykeeper-two-step-checkup [due]="d" (done)="done.set(done() + 1); due.set(null)" />
  }`,
})
class HostComponent {
  readonly due = signal<TwoStepCheckupDue | null>({ providers: [0, 7] });
  readonly done = signal(0);
}

describe("the vault page's check-up line", () => {
  let fixture: ComponentFixture<HostComponent>;
  let stateProvider: FakeStateProvider;

  const el = () => fixture.nativeElement as HTMLElement;
  const line = () => el().querySelector('[data-testid="two-step-checkup"]');
  const click = (id: string) =>
    el().querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click();

  async function settle() {
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    fixture.detectChanges();
  }

  beforeEach(async () => {
    const accounts = mockAccountServiceWith(USER_ID, { email: "ana@example.test" });
    stateProvider = new FakeStateProvider(accounts);
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [
        { provide: AccountService, useValue: accounts },
        { provide: StateProvider, useValue: stateProvider },
        { provide: DialogService, useValue: {} },
        { provide: I18nService, useValue: { t: (key: string) => MESSAGES[key]?.message ?? key } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    await settle();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("says it in one line, with Check it and Not now", () => {
    expect(line()?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Check your second step still works Check it · Not now",
    );
  });

  it("Check it opens the check with the methods it can check, and the line goes once it works", async () => {
    const opened = jest
      .spyOn(KeykeeperTwoStepCheckupDialogComponent, "open")
      .mockResolvedValueOnce("failed")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("works");

    click("two-step-checkup-check-it");
    await settle();
    expect(opened.mock.calls[0][1]).toEqual({ providers: [0, 7] });
    // It didn't work, or the check was closed: the line stays.
    expect(line()).not.toBeNull();
    click("two-step-checkup-check-it");
    await settle();
    expect(line()).not.toBeNull();

    click("two-step-checkup-check-it");
    await settle();
    expect(line()).toBeNull();
    expect(fixture.componentInstance.done()).toBe(1);
  });

  it("Not now hides it and keeps when, for this account on this device", async () => {
    click("two-step-checkup-not-now");
    await settle();

    expect(line()).toBeNull();
    const saidAt = await firstValueFrom(
      stateProvider.getUser(USER_ID, KEYKEEPER_TWO_STEP_CHECKUP_NOT_NOW_AT).state$,
    );
    expect(Math.abs(Date.now() - (saidAt ?? 0))).toBeLessThan(60_000);
  });
});
