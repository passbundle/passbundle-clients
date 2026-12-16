import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { MasterPasswordSalt } from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { DialogService, ToastService } from "@bitwarden/components";
import { PasswordGenerationServiceAbstraction } from "@bitwarden/generator-legacy";
import { KdfConfigService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { Argon2KdfConfig, KdfConfig, KdfType, PBKDF2KdfConfig } from "@bitwarden/legacy-crypto";

import { InputPasswordComponent, InputPasswordFlow } from "./input-password.component";
import { NEW_ACCOUNT_KDF_CONFIG } from "./keykeeper-new-account-kdf";

// Keykeeper: a new account is made with Argon2id at 64 MiB, 6 passes, 4 lanes
// (DESIGN.md, "Password KDFs"), in the web vault and the extension alike,
// since both make one through this form. An account that already exists
// keeps its own settings.
describe("InputPasswordComponent, the KDF settings it makes a password with", () => {
  const email = "ana.lopez@example.test";
  const password = "correct horse battery staple 1";
  const userId = "6a1f0c2e-8b3d-4c5e-9f60-7a8b9c0d1e2f" as UserId;
  const salt = email as MasterPasswordSalt;

  let fixture: ComponentFixture<InputPasswordComponent>;
  let kdfConfigService: MockProxy<KdfConfigService>;
  let masterPasswordService: MockProxy<MasterPasswordServiceAbstraction>;
  let validationService: MockProxy<ValidationService>;
  let dialogService: MockProxy<DialogService>;

  beforeEach(async () => {
    kdfConfigService = mock<KdfConfigService>();
    masterPasswordService = mock<MasterPasswordServiceAbstraction>();
    masterPasswordService.emailToSalt.mockReturnValue(salt);
    masterPasswordService.saltForUser$.mockReturnValue(of(salt));
    validationService = mock<ValidationService>();
    // A weak password's warning, should one be asked, is accepted.
    dialogService = mock<DialogService>();
    dialogService.openSimpleDialog.mockResolvedValue(true);

    await TestBed.configureTestingModule({
      imports: [InputPasswordComponent],
      providers: [
        provideNoopAnimations(),
        { provide: AuditService, useValue: mock<AuditService>() },
        { provide: CipherService, useValue: mock<CipherService>() },
        { provide: DialogService, useValue: dialogService },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        { provide: KdfConfigService, useValue: kdfConfigService },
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
      // Only the form's logic is under test, not what it draws.
      .overrideTemplate(InputPasswordComponent, "")
      // The component's own imports (JslibModule's DialogModule) provide the
      // real dialog service, which would open a real dialog.
      .overrideProvider(DialogService, { useValue: dialogService })
      .compileComponents();

    fixture = TestBed.createComponent(InputPasswordComponent);
  });

  /** Opens the form for a flow, fills it in, and submits it. */
  async function submit(flow: InputPasswordFlow, forUser?: UserId) {
    fixture.componentRef.setInput("flow", flow);
    fixture.componentRef.setInput("email", email);
    if (forUser) {
      fixture.componentRef.setInput("userId", forUser);
    }
    fixture.detectChanges();
    const component = fixture.componentInstance;
    // A strong password, as the strength meter (not drawn here) would score
    // it, so no warning is asked.
    component["passwordStrengthScore"] = 4;
    component["formGroup"].patchValue({
      currentPassword: "the old master password",
      newPassword: password,
      newPasswordConfirm: password,
      checkForBreaches: false,
    });
    const result = await component.submit();
    expect(validationService.showError).not.toHaveBeenCalled();
    expect(dialogService.openSimpleDialog).not.toHaveBeenCalled();
    return result;
  }

  it("is Argon2id at 64 MiB, 6 passes, 4 lanes, which upstream's own checks take", () => {
    expect(NEW_ACCOUNT_KDF_CONFIG).toBeInstanceOf(Argon2KdfConfig);
    expect(NEW_ACCOUNT_KDF_CONFIG).toMatchObject({
      kdfType: KdfType.Argon2id,
      iterations: 6,
      memory: 64,
      parallelism: 4,
    });
    expect(() => NEW_ACCOUNT_KDF_CONFIG.validateKdfConfigForSetting()).not.toThrow();
    expect(() => NEW_ACCOUNT_KDF_CONFIG.validateKdfConfigForPrelogin()).not.toThrow();
    expect(NEW_ACCOUNT_KDF_CONFIG.toSdkConfig()).toEqual({
      argon2id: { iterations: 6, memory: 64, parallelism: 4 },
    });
  });

  it("makes a new account with those settings, without asking for an account's own", async () => {
    const result = await submit(InputPasswordFlow.SetInitialPasswordAccountRegistration);

    expect(result?.kdfConfig).toBe(NEW_ACCOUNT_KDF_CONFIG);
    expect(result?.kdfConfig).toEqual(new Argon2KdfConfig(6, 64, 4));
    expect(result?.salt).toBe(salt);
    expect(kdfConfigService.getKdfConfig$).not.toHaveBeenCalled();
  });

  it("keeps an existing PBKDF2 account's own settings when it changes its password", async () => {
    const own = new PBKDF2KdfConfig(600_000);
    kdfConfigService.getKdfConfig$.mockReturnValue(of(own));

    const result = await submit(InputPasswordFlow.ChangePassword, userId);

    expect(kdfConfigService.getKdfConfig$).toHaveBeenCalledWith(userId);
    expect(result?.kdfConfig).toBe(own);
    expect(result?.kdfConfig).toEqual(new PBKDF2KdfConfig(600_000));
  });

  // Someone who joined with single sign-on, or was invited, and has no master password yet: the server
  // gives a new account's settings for them, and an account from before keeps PBKDF2.
  const fromTheServer: [string, KdfConfig][] = [
    ["a new account's", new Argon2KdfConfig(6, 64, 4)],
    ["PBKDF2", new PBKDF2KdfConfig(600_000)],
  ];
  it.each(fromTheServer)(
    "makes a first master password with the settings the server gives (%s)",
    async (_, own) => {
      kdfConfigService.getKdfConfig$.mockReturnValue(of(own));

      const result = await submit(InputPasswordFlow.SetInitialPasswordAuthedUser, userId);

      expect(kdfConfigService.getKdfConfig$).toHaveBeenCalledWith(userId);
      expect(result?.kdfConfig).toBe(own);
    },
  );
});
