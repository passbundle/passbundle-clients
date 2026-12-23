// Keykeeper: the new master password at the end of a recovery (DESIGN.md, "The
// recovery code (D47.1)", "Using it", step 8, and "Master password rules
// (D47.3)"): one new master password and its confirmation, no current one and
// no hint, the rules and the guide as changing it has them, the account's own
// KDF settings, and the email as salt, with nobody signed in.

import { CUSTOM_ELEMENTS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { mock, MockProxy } from "jest-mock-extended";

import { PasswordStrengthV2Component } from "@bitwarden/angular/tools/password-strength/password-strength-v2.component";
import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { MasterPasswordSalt } from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { ToastService } from "@bitwarden/components";
import { PasswordGenerationServiceAbstraction } from "@bitwarden/generator-legacy";
import { KdfConfigService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { PBKDF2KdfConfig } from "@bitwarden/legacy-crypto";

import { InputPasswordComponent, InputPasswordFlow } from "./input-password.component";

const GUIDE =
  "Long beats complicated. Write a sentence or phrase only you would think of, at least 15 characters. Spaces are fine. We can't reset it, so make it one you'll remember.";
const EMAIL = "ana.lopez@example.test";
const GOOD = "seven owls hum softly at dawn";
/** The account's own KDF settings, from the release: not a new account's. */
const ACCOUNT_KDF = new PBKDF2KdfConfig(650000);

// Ours in their words, upstream's as their keys ("newMasterPass").
const i18n = {
  t: (key: string, ...values: unknown[]) =>
    key.startsWith("keykeeper") ? translate(key, ...values.map(String)) : key,
};

describe("InputPasswordComponent, at the end of a recovery", () => {
  let fixture: ComponentFixture<InputPasswordComponent>;
  let kdfConfigService: MockProxy<KdfConfigService>;
  let masterPasswordService: MockProxy<MasterPasswordServiceAbstraction>;
  let validationService: MockProxy<ValidationService>;
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    kdfConfigService = mock<KdfConfigService>();
    masterPasswordService = mock<MasterPasswordServiceAbstraction>();
    masterPasswordService.emailToSalt.mockImplementation(
      (email) => email.trim().toLowerCase() as MasterPasswordSalt,
    );
    validationService = mock<ValidationService>();
    const audit = mock<AuditService>();
    audit.passwordLeaked.mockResolvedValue(0);

    await TestBed.configureTestingModule({
      imports: [InputPasswordComponent],
      providers: [
        provideNoopAnimations(),
        { provide: AuditService, useValue: audit },
        { provide: CipherService, useValue: mock<CipherService>() },
        { provide: I18nService, useValue: i18n },
        { provide: KdfConfigService, useValue: kdfConfigService },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: MasterPasswordServiceAbstraction, useValue: masterPasswordService },
        {
          provide: PasswordGenerationServiceAbstraction,
          useValue: mock<PasswordGenerationServiceAbstraction>(),
        },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: PolicyService, useValue: mock<PolicyService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: ValidationService, useValue: validationService },
      ],
    })
      // The strength meter has its own needs and nothing to do with this flow.
      .overrideComponent(InputPasswordComponent, {
        remove: { imports: [PasswordStrengthV2Component] },
        add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(InputPasswordComponent);
    fixture.componentRef.setInput("flow", InputPasswordFlow.KeykeeperRecovery);
    fixture.componentRef.setInput("email", EMAIL);
    fixture.componentRef.setInput("keykeeperKdfConfig", ACCOUNT_KDF);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it("asks for a new master password and its confirmation only, under the guide", () => {
    const inputs = [...el().querySelectorAll("input")].map((input) => input.id);
    expect(inputs).toEqual([
      "input-password-form_new-password",
      "input-password-form_new-password-confirm",
    ]);
    expect(el().textContent).toContain("newMasterPass");
    expect(el().textContent).toContain("confirmNewMasterPass");
    expect(el().textContent).not.toContain("currentMasterPass");
    expect(el().textContent).not.toMatch(/hint/i);
    expect(
      el().querySelector('[data-testid="keykeeper-master-password-guide"]')?.textContent?.trim(),
    ).toBe(GUIDE);
  });

  it("gives the new master password with the account's KDF settings and the email as salt", async () => {
    const component = fixture.componentInstance;
    const emitted: unknown[] = [];
    component.onPasswordFormSubmit.subscribe((result) => emitted.push(result));
    component["formGroup"].patchValue({ newPassword: GOOD, newPasswordConfirm: GOOD });

    const result = await component.submit();

    expect(validationService.showError).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      newPassword: GOOD,
      kdfConfig: ACCOUNT_KDF,
      salt: EMAIL,
      keykeeperBreachUnchecked: false,
    });
    expect(result?.currentPassword).toBeUndefined();
    expect(emitted).toEqual([result]);
    // Nobody is signed in: nothing is read for an account.
    expect(kdfConfigService.getKdfConfig$).not.toHaveBeenCalled();
    expect(masterPasswordService.saltForUser$).not.toHaveBeenCalled();
  });

  it("holds the rules: a password they refuse isn't given", async () => {
    const component = fixture.componentInstance;
    const emitted: unknown[] = [];
    component.onPasswordFormSubmit.subscribe((result) => emitted.push(result));
    component["formGroup"].patchValue({
      newPassword: "too short",
      newPasswordConfirm: "too short",
    });

    expect(await component.submit()).toBeUndefined();
    expect(emitted).toEqual([]);
  });

  it("refuses to go on without the account's KDF settings", async () => {
    fixture.componentRef.setInput("keykeeperKdfConfig", undefined);
    const component = fixture.componentInstance;
    component["formGroup"].patchValue({ newPassword: GOOD, newPasswordConfirm: GOOD });

    expect(await component.submit()).toBeUndefined();
    expect(validationService.showError).toHaveBeenCalledWith(new Error("KdfConfig not found."));
  });

  it("refuses a signed-in account's id, which this flow never has", async () => {
    fixture.componentRef.setInput("userId", "someone-signed-in");
    const component = fixture.componentInstance;
    component["formGroup"].patchValue({ newPassword: GOOD, newPasswordConfirm: GOOD });

    expect(await component.submit()).toBeUndefined();
    expect(validationService.showError).toHaveBeenCalled();
  });
});
