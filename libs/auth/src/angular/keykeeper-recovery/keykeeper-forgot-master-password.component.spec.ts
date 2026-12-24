// Keykeeper: "Forgot your master password?" (DESIGN.md, "The recovery code
// (D47.1)", "Using it", step 1): the email and one choice, "Use my recovery
// code". Helpers come with the second part.

import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { KeykeeperForgotMasterPasswordComponent } from "./keykeeper-forgot-master-password.component";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";
import { brandI18n } from "./keykeeper-recovery.spec-util";

describe("KeykeeperForgotMasterPasswordComponent", () => {
  let fixture: ComponentFixture<KeykeeperForgotMasterPasswordComponent>;
  let router: MockProxy<Router>;

  const el = () => fixture.nativeElement as HTMLElement;

  async function render(params: Record<string, string>) {
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);
    await TestBed.configureTestingModule({
      imports: [KeykeeperForgotMasterPasswordComponent],
      providers: [
        { provide: I18nService, useValue: brandI18n() },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: { queryParams: of(params) } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(KeykeeperForgotMasterPasswordComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it("sweeps what a recovery's release gave out of storage once past its end, when it opens", async () => {
    const sweep = jest.spyOn(KeykeeperRecoveryService.prototype, "sweep");

    await render({});

    expect(sweep).toHaveBeenCalled();
    sweep.mockRestore();
  });

  it("shows the email and one choice, Use my recovery code", async () => {
    await render({ email: "ana@example.test" });

    expect(el().querySelector('[data-testid="keykeeper-forgot-email"]')?.textContent?.trim()).toBe(
      "ana@example.test",
    );
    const buttons = Array.from(el().querySelectorAll("button")).map((b) => b.textContent?.trim());
    expect(buttons).toEqual(["Use my recovery code"]);
    expect(el().textContent).not.toMatch(/helper/i);
  });

  it("goes on to the words with the email", async () => {
    await render({ email: "ana@example.test" });

    (el().querySelector('[data-testid="keykeeper-forgot-use-code"]') as HTMLElement).click();
    await fixture.whenStable();

    expect(router.navigate).toHaveBeenCalledWith([KEYKEEPER_RECOVERY_ROUTES.code]);
    expect(TestBed.inject(KeykeeperRecoveryService).inProgress()).toMatchObject({
      email: "ana@example.test",
      kind: "code",
    });
  });

  it("shows no email when the address isn't one", async () => {
    await render({ email: "not an email" });

    expect(el().querySelector('[data-testid="keykeeper-forgot-email"]')).toBeNull();
  });
});
