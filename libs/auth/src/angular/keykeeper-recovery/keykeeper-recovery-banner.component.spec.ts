// Keykeeper: the sign-in page's "You're getting back into this account" for a
// request kept on this device (DESIGN.md, "The recovery code (D47.1)", "Using
// it", step 5).

import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject, firstValueFrom } from "rxjs";

import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { GlobalStateProvider } from "@bitwarden/common/platform/state";
import { FakeGlobalStateProvider } from "@bitwarden/common/spec";

import { KeykeeperRecoveryBannerComponent } from "./keykeeper-recovery-banner.component";
import {
  KEYKEEPER_RECOVERY_REQUESTS,
  KEYKEEPER_RECOVERY_ROUTES,
  keykeeperRecoveryKey,
  KeykeeperRecoveryService,
  keykeeperRecoveryWhen,
} from "./keykeeper-recovery.service";
import { brandI18n, RECOVERY_ID, RECOVERY_TOKEN } from "./keykeeper-recovery.spec-util";

const SERVER = "https://vault.example.test/api";
const ENDS_AT = "2026-12-18T10:41:00.000000Z";

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KeykeeperRecoveryBannerComponent],
  template: `<auth-keykeeper-recovery-banner [email]="email()" />`,
})
class SignInPageComponent {
  readonly email = signal("");
}

describe("KeykeeperRecoveryBannerComponent", () => {
  let fixture: ComponentFixture<SignInPageComponent>;
  let router: MockProxy<Router>;
  let state: FakeGlobalStateProvider;

  const el = () => fixture.nativeElement as HTMLElement;
  const banner = () => el().querySelector('[data-testid="keykeeper-recovery-banner"]');

  async function show(email: string) {
    fixture.componentInstance.email.set(email);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    state = new FakeGlobalStateProvider();
    const env = mock<Environment>();
    env.getApiUrl.mockReturnValue(SERVER);
    await TestBed.configureTestingModule({
      imports: [SignInPageComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: GlobalStateProvider, useValue: state },
        { provide: EnvironmentService, useValue: { environment$: new BehaviorSubject(env) } },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    await state.get(KEYKEEPER_RECOVERY_REQUESTS).update(() => ({
      [keykeeperRecoveryKey(SERVER, "ana@example.test")]: {
        id: RECOVERY_ID,
        token: RECOVERY_TOKEN,
        kind: "second-step",
        endsAt: ENDS_AT,
        endsTwoStep: true,
      },
      [keykeeperRecoveryKey(SERVER, "bo@example.test")]: {
        id: "another",
        token: RECOVERY_TOKEN,
        kind: "code",
        endsAt: null,
        endsTwoStep: false,
      },
    }));
    fixture = TestBed.createComponent(SignInPageComponent);
  });

  it("sweeps a request whose release has ended out of storage when the sign-in page opens", async () => {
    const released = Date.parse("2026-11-01T10:00:00.000Z");
    await state.get(KEYKEEPER_RECOVERY_REQUESTS).update((kept) => ({
      ...(kept ?? {}),
      [keykeeperRecoveryKey(SERVER, "cy@example.test")]: {
        id: "ended",
        token: RECOVERY_TOKEN,
        kind: "code",
        endsAt: "2026-10-29T10:00:00.000000Z",
        endsTwoStep: false,
        released: {
          wrap: "2.AAAAAAAAAAAAAAAAAAAAAA==|" + "A".repeat(108) + "|" + "A".repeat(43) + "=",
          userId: "00000000-0000-0000-0000-000000000001",
          privateKey: "2.iv==|data==|mac==",
          kemPrivateKey: null,
          kdf: { kdfType: 0, iterations: 600000 },
          releasedAt: new Date(released).toISOString(),
          endsAt: new Date(released + 7 * 24 * 60 * 60 * 1000).toISOString(),
        },
      },
    }));

    fixture = TestBed.createComponent(SignInPageComponent);
    await show("cy@example.test");

    const kept = await firstValueFrom(state.get(KEYKEEPER_RECOVERY_REQUESTS).state$);
    expect(Object.keys(kept ?? {})).toEqual([
      keykeeperRecoveryKey(SERVER, "ana@example.test"),
      keykeeperRecoveryKey(SERVER, "bo@example.test"),
    ]);
    expect(banner()).toBeNull();
  });

  it("says when the vault opens, for an email with a request waiting here", async () => {
    await show("Ana@Example.test");

    const when = keykeeperRecoveryWhen(ENDS_AT, "en-US")!;
    expect(banner()?.textContent).toContain(
      `You're getting back into this account. Your vault opens on ${when.date} at ${when.time}.`,
    );
    expect(banner()?.textContent).toContain("Go to it");
  });

  it("says nothing for another email, or a request whose wait hasn't started", async () => {
    await show("someone@example.test");
    expect(banner()).toBeNull();

    await show("bo@example.test");
    expect(banner()).toBeNull();

    await show("");
    expect(banner()).toBeNull();
  });

  it("goes to the waiting page with the request", async () => {
    await show("ana@example.test");

    (el().querySelector('[data-testid="keykeeper-recovery-banner-go"]') as HTMLElement).click();
    await fixture.whenStable();

    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.waiting]);
    expect(TestBed.inject(KeykeeperRecoveryService).inProgress()).toMatchObject({
      email: "ana@example.test",
      id: RECOVERY_ID,
      token: RECOVERY_TOKEN,
      kind: "second-step",
      endsAt: ENDS_AT,
    });
  });
});
