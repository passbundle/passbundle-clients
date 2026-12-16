import { CommonModule } from "@angular/common";
import { NO_ERRORS_SCHEMA } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { NoopAnimationsModule } from "@angular/platform-browser/animations";
import { mock, MockProxy } from "jest-mock-extended";
import { of, Subject } from "rxjs";

import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { TwoFactorService } from "@bitwarden/common/auth/two-factor";
import { TwoFactorAuthenticatorUpdateResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-authenticator-update.response";
import { TwoFactorDuoUpdateResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-duo-update.response";
import { TwoFactorEmailUpdateResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-email-update.response";
import { TwoFactorRecoverResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-recover.response";
import { TwoFactorWebAuthnUpdateResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-web-authn-update.response";
import { TwoFactorYubiKeyUpdateResponse } from "@bitwarden/common/auth/two-factor/response/two-factor-yubi-key-update.response";
import { BillingAccountProfileStateService } from "@bitwarden/common/billing/abstractions/account/billing-account-profile-state.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { mockAccountServiceWith } from "@bitwarden/common/spec";
import { UserId } from "@bitwarden/common/types/guid";
import { DIALOG_DATA, DialogRef, DialogService, ToastService } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { showMadeRecoveryCode } from "./keykeeper-made-recovery-code";
import { TwoFactorRecoveryComponent } from "./two-factor-recovery.component";
import { TwoFactorSetupComponent } from "./two-factor-setup.component";
import { TwoFactorVerifyComponent } from "./two-factor-verify.component";

// Keykeeper: the server keeps only a hash of the two-step recovery code, so
// it's shown once, by the answer that made it: turning on the first method,
// or "Make a new recovery code" (DESIGN.md, "Two-step login at sign-up").

/** A code as the server makes it: 20 random bytes in base32. */
const CODE = "JBSWY3DPEHPK3PXPKRSXG2LOMVZXG43U";
const IN_FOURS = "JBSW Y3DP EHPK 3PXP KRSX G2LO MVZX G43U";

/** A dialog that closes at once, with `result`. */
const closing = (result: unknown) => ({ closed: of(result) }) as unknown as DialogRef<unknown>;

describe("the two-step recovery code made when the first method is turned on", () => {
  it("is read from the answer to turning each method on, and is null when the answer has none", () => {
    const answers = [
      (r: object) =>
        new TwoFactorAuthenticatorUpdateResponse({
          authenticator: { enabled: true, key: "KEY" },
          ...r,
        }),
      (r: object) =>
        new TwoFactorDuoUpdateResponse({ duo: { enabled: true, host: "api.example.test" }, ...r }),
      (r: object) => new TwoFactorEmailUpdateResponse({ ...r }),
      (r: object) =>
        new TwoFactorWebAuthnUpdateResponse({ webAuthn: { enabled: true, keys: [] }, ...r }),
      (r: object) => new TwoFactorYubiKeyUpdateResponse({ yubiKey: { enabled: true }, ...r }),
    ];
    for (const answer of answers) {
      expect(answer({ keykeeperRecoveryCode: CODE }).keykeeperRecoveryCode).toBe(CODE);
      expect(answer({}).keykeeperRecoveryCode).toBeNull();
    }
  });

  it("opens the recovery code dialog with it, and goes on once the dialog is closed", async () => {
    const dialogService = mock<DialogService>();
    const closed = new Subject<void>();
    dialogService.open.mockReturnValue({ closed } as unknown as DialogRef<unknown>);

    let done = false;
    const shown = showMadeRecoveryCode(dialogService, CODE).then(() => {
      done = true;
    });
    expect(dialogService.open).toHaveBeenCalledTimes(1);
    const [component, config] = dialogService.open.mock.calls[0];
    expect(component).toBe(TwoFactorRecoveryComponent);
    const data = config?.data as { response: { response: TwoFactorRecoverResponse } };
    expect(data.response.response.code).toBe(CODE);
    await Promise.resolve();
    expect(done).toBe(false);
    closed.next();
    closed.complete();
    await shown;
    expect(done).toBe(true);
  });

  it("opens nothing when turning the method on made no code (the account had one)", async () => {
    const dialogService = mock<DialogService>();
    await showMadeRecoveryCode(dialogService, null);
    await showMadeRecoveryCode(dialogService, undefined);
    await showMadeRecoveryCode(dialogService, "");
    expect(dialogService.open).not.toHaveBeenCalled();
  });
});

describe("the two-step recovery code dialog", () => {
  async function open(code: string | null) {
    await TestBed.configureTestingModule({
      imports: [TwoFactorRecoveryComponent, NoopAnimationsModule],
      providers: [
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: DialogRef, useValue: { close: jest.fn() } },
        {
          provide: DIALOG_DATA,
          useValue: { response: { response: new TwoFactorRecoverResponse({ code }) } },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(TwoFactorRecoveryComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it("shows the code in fours and says it won't be shown again", async () => {
    const page = await open(CODE.toLowerCase());

    expect(page.querySelector("code")?.textContent?.trim()).toBe(IN_FOURS);
    expect(
      page.querySelector("[data-testid='two-step-recovery-shown-once']")?.textContent,
    ).toContain("twoStepRecoveryCodeShownOnce");
  });
});

describe("Settings, Two-step login: Make a new recovery code", () => {
  let dialogService: MockProxy<DialogService>;

  async function open() {
    dialogService = mock<DialogService>();
    const twoFactorService = mock<TwoFactorService>();
    twoFactorService.getEnabledTwoFactorProviders.mockResolvedValue({ data: [] } as never);
    const policyService = mock<PolicyService>();
    policyService.policyAppliesToUser$.mockReturnValue(of(false));
    const billing = mock<BillingAccountProfileStateService>();
    billing.hasPremiumFromAnySource$.mockReturnValue(of(false));

    TestBed.overrideComponent(TwoFactorSetupComponent, {
      set: { imports: [CommonModule, I18nPipe], schemas: [NO_ERRORS_SCHEMA] },
    });
    await TestBed.configureTestingModule({
      imports: [TwoFactorSetupComponent],
      providers: [
        { provide: DialogService, useValue: dialogService },
        { provide: TwoFactorService, useValue: twoFactorService },
        { provide: MessagingService, useValue: mock<MessagingService>() },
        { provide: PolicyService, useValue: policyService },
        { provide: BillingAccountProfileStateService, useValue: billing },
        { provide: AccountService, useValue: mockAccountServiceWith("user-1" as UserId) },
        { provide: ConfigService, useValue: { getFeatureFlag$: () => of(false) } },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: UserVerificationService, useValue: mock<UserVerificationService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(TwoFactorSetupComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it("offers to make a new code, never to view the old one, and says it's shown once", async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;

    const callout = page.querySelector("bit-callout");
    expect(callout?.textContent).toContain("twoStepRecoveryCodeDesc");
    expect(callout?.querySelector("button")?.textContent?.trim()).toBe(
      "makeNewTwoStepRecoveryCode",
    );
    expect(page.textContent).not.toContain("viewRecoveryCode");
    expect(page.textContent).not.toContain("yourSingleUseRecoveryCode");
  });

  it("asks for the master password, then shows the new code the server made", async () => {
    const fixture = await open();
    const made = { response: new TwoFactorRecoverResponse({ code: CODE }), secret: "hash" };
    dialogService.open.mockReturnValueOnce(closing(made)).mockReturnValueOnce(closing(undefined));

    await fixture.componentInstance.recoveryCode();

    expect(dialogService.open).toHaveBeenCalledTimes(2);
    expect(dialogService.open.mock.calls[0][0]).toBe(TwoFactorVerifyComponent);
    expect(dialogService.open.mock.calls[0][1]?.data).toEqual(
      expect.objectContaining({ type: -1 }),
    );
    expect(dialogService.open.mock.calls[1][0]).toBe(TwoFactorRecoveryComponent);
    expect(dialogService.open.mock.calls[1][1]?.data).toBe(made);
  });

  it("shows nothing when the master password dialog is closed", async () => {
    const fixture = await open();
    dialogService.open.mockReturnValueOnce(closing(undefined));

    await fixture.componentInstance.recoveryCode();

    expect(dialogService.open).toHaveBeenCalledTimes(1);
  });
});
