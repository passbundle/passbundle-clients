// Keykeeper: no master password hint (DESIGN.md, "No master password hint
// (D64)"): every screen that sets or changes a master password draws this form
// (sign-up, joining by invitation, a first password after single sign-on,
// changing it, with or without a new account key, and setting someone else's),
// and none of them asks for a hint. Drawn with its own template.

import { CUSTOM_ELEMENTS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { mock } from "jest-mock-extended";
import { of } from "rxjs";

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
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { ToastService } from "@bitwarden/components";
import { PasswordGenerationServiceAbstraction } from "@bitwarden/generator-legacy";
import { KdfConfigService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { DEFAULT_KDF_CONFIG } from "@bitwarden/legacy-crypto";

import { InputPasswordComponent, InputPasswordFlow } from "./input-password.component";

const GUIDE =
  "Your master password is the one password we can't reset. Make it a sentence only you would write: at least 15 characters, used nowhere else, and not a quote or a song lyric. Spaces are fine.";
const USER = "ana-user-id" as UserId;
const EMAIL = "ana.lopez@example.test";
const GOOD = "seven owls hum softly at dawn";

// Ours in their words, upstream's as their keys ("masterPassHintLabel").
const i18n = {
  t: (key: string, ...values: unknown[]) =>
    key.startsWith("keykeeper") ? translate(key, ...values.map(String)) : key,
};

describe("InputPasswordComponent, drawn", () => {
  let fixture: ComponentFixture<InputPasswordComponent>;
  const el = () => fixture.nativeElement as HTMLElement;

  async function draw(flow: InputPasswordFlow) {
    const kdf = mock<KdfConfigService>();
    kdf.getKdfConfig$.mockReturnValue(of(DEFAULT_KDF_CONFIG));
    const masterPassword = mock<MasterPasswordServiceAbstraction>();
    masterPassword.saltForUser$.mockReturnValue(of("salt" as MasterPasswordSalt));
    masterPassword.emailToSalt.mockReturnValue("salt" as MasterPasswordSalt);
    const audit = mock<AuditService>();
    audit.passwordLeaked.mockResolvedValue(0);

    await TestBed.configureTestingModule({
      imports: [InputPasswordComponent],
      providers: [
        provideNoopAnimations(),
        { provide: AuditService, useValue: audit },
        { provide: CipherService, useValue: mock<CipherService>() },
        { provide: I18nService, useValue: i18n },
        { provide: KdfConfigService, useValue: kdf },
        { provide: LogService, useValue: mock<LogService>() },
        { provide: MasterPasswordServiceAbstraction, useValue: masterPassword },
        {
          provide: PasswordGenerationServiceAbstraction,
          useValue: mock<PasswordGenerationServiceAbstraction>(),
        },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: PolicyService, useValue: mock<PolicyService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: ValidationService, useValue: mock<ValidationService>() },
      ],
    })
      // The strength meter has its own needs and nothing to do with the hint.
      .overrideComponent(InputPasswordComponent, {
        remove: { imports: [PasswordStrengthV2Component] },
        add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(InputPasswordComponent);
    fixture.componentRef.setInput("flow", flow);
    if (flow !== InputPasswordFlow.ChangePasswordDelegation) {
      fixture.componentRef.setInput("email", EMAIL);
    }
    if (
      flow !== InputPasswordFlow.ChangePasswordDelegation &&
      flow !== InputPasswordFlow.SetInitialPasswordAccountRegistration
    ) {
      fixture.componentRef.setInput("userId", USER);
    }
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const inputs = () => [...el().querySelectorAll("input")].map((input) => input.id);

  const screens: [string, InputPasswordFlow, string[], boolean][] = [
    [
      "signing up, or joining by invitation",
      InputPasswordFlow.SetInitialPasswordAccountRegistration,
      ["new-password", "new-password-confirm"],
      true,
    ],
    [
      "a first master password after single sign-on",
      InputPasswordFlow.SetInitialPasswordAuthedUser,
      ["new-password", "new-password-confirm"],
      true,
    ],
    [
      "changing it",
      InputPasswordFlow.ChangePassword,
      ["current-password", "new-password", "new-password-confirm"],
      true,
    ],
    [
      "changing it, with a new account key",
      InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation,
      ["current-password", "new-password", "new-password-confirm", "rotate-user-key"],
      true,
    ],
    [
      "setting someone else's",
      InputPasswordFlow.ChangePasswordDelegation,
      ["new-password", "new-password-confirm"],
      false,
    ],
  ];

  it.each(screens)(
    "asks for no hint, and has the guide where it belongs: %s",
    async (_, flow, fields, guided) => {
      await draw(flow);
      expect(inputs()).toEqual(fields.map((field) => `input-password-form_${field}`));
      expect(el().textContent).not.toMatch(/hint/i);
      const guide = el().querySelector('[data-testid="keykeeper-master-password-guide"]');
      expect(guide?.textContent?.trim()).toBe(guided ? GUIDE : undefined);
    },
  );

  it("gives an empty hint with the master password", async () => {
    await draw(InputPasswordFlow.SetInitialPasswordAccountRegistration);
    const component = fixture.componentInstance;
    component["passwordStrengthScore"] = 4;
    component["formGroup"].patchValue({ newPassword: GOOD, newPasswordConfirm: GOOD });
    const result = await component.submit();
    expect(result?.newPassword).toBe(GOOD);
    expect(result?.newPasswordHint).toBe("");
  });
});
