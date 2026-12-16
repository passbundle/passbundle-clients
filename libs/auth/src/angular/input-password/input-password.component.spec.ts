// Keykeeper: the master password rules in upstream's input password component
// (DESIGN.md, "Master password rules (D47.3)"), which every screen that sets or
// changes a master password uses: the rules under the field, the breach check
// always made (a match refused, a check that couldn't be made taken and asked
// again at the next unlock), the organization's policy on top, the guide, and
// Suggest one. The component is made without its template.

import { ChangeDetectorRef, DestroyRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { FormBuilder } from "@angular/forms";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { AccountInfo, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { translate } from "@bitwarden/common/billing/keykeeper/plan-messages.spec-util";
import { PwnedPasswordsUnavailableError } from "@bitwarden/common/dirt/keykeeper/pwned-passwords";
import { KeykeeperMasterPasswordRecheck } from "@bitwarden/common/key-management/keykeeper/master-password-recheck";
import { masterPasswordProblem } from "@bitwarden/common/key-management/keykeeper/master-password-rules";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import { MasterPasswordSalt } from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
// eslint-disable-next-line no-restricted-imports
import { DialogService, ToastService } from "@bitwarden/components";
import { PasswordGenerationServiceAbstraction } from "@bitwarden/generator-legacy";
import { KdfConfigService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { DEFAULT_KDF_CONFIG } from "@bitwarden/legacy-crypto";

import { InputPasswordComponent, InputPasswordFlow } from "./input-password.component";
import { PasswordInputResult } from "./password-input-result";

const USER = "ana-user-id" as UserId;
const EMAIL = "ana.lopez@example.test";
const GOOD = "seven owls hum softly at dawn";

/**
 * Ours from brand/messages.en.json (a key that isn't there fails), upstream's
 * as their keys, followed by their values.
 */
const i18n = {
  t: (key: string, ...values: unknown[]) =>
    key.startsWith("keykeeper")
      ? translate(key, ...values.map(String))
      : [key, ...values.map(String)].join(" "),
};

describe("InputPasswordComponent, with the master password rules", () => {
  let audit: MockProxy<AuditService>;
  let policy: MockProxy<PolicyService>;
  let toast: MockProxy<ToastService>;
  let dialog: MockProxy<DialogService>;
  let recheck: MockProxy<KeykeeperMasterPasswordRecheck>;
  let component: InputPasswordComponent;
  let emitted: PasswordInputResult[];

  /** The component in a flow, as a screen would set it up. */
  function make(flow: InputPasswordFlow, setUp: (c: InputPasswordComponent) => void = () => {}) {
    const kdf = mock<KdfConfigService>();
    kdf.getKdfConfig$.mockReturnValue(of(DEFAULT_KDF_CONFIG));
    const masterPassword = mock<MasterPasswordServiceAbstraction>();
    masterPassword.saltForUser$.mockReturnValue(of("salt" as MasterPasswordSalt));
    masterPassword.emailToSalt.mockReturnValue("salt" as MasterPasswordSalt);
    const accounts = mock<AccountService>();
    const signedInAccounts: Record<UserId, AccountInfo> = {
      [USER]: {
        email: EMAIL,
        emailVerified: true,
        name: "Quintavius Bellingham",
        creationDate: undefined,
      },
    };
    accounts.accounts$ = of(signedInAccounts);

    TestBed.configureTestingModule({
      providers: [
        { provide: AccountService, useValue: accounts },
        { provide: KeykeeperMasterPasswordRecheck, useValue: recheck },
      ],
    });
    component = TestBed.runInInjectionContext(
      () =>
        new InputPasswordComponent(
          audit,
          mock<CipherService>(),
          mock<ChangeDetectorRef>(),
          dialog,
          { onDestroy: () => () => {} } as unknown as DestroyRef,
          new FormBuilder(),
          i18n as unknown as I18nService,
          kdf,
          masterPassword,
          mock<PasswordGenerationServiceAbstraction>(),
          mock<PlatformUtilsService>(),
          policy,
          toast,
          mock<ValidationService>(),
        ),
    );
    component.flow = flow;
    setUp(component);
    emitted = [];
    component.onPasswordFormSubmit.subscribe((result) => emitted.push(result));
    component.ngOnInit();
  }

  const form = () => component["formGroup"];

  function type(password: string, again = password) {
    form().controls.newPassword.setValue(password);
    form().controls.newPasswordConfirm.setValue(again);
  }

  /** What the field says under it, as bit-error shows a custom error. */
  function said(): string | null {
    const errors = form().controls.newPassword.errors ?? {};
    return errors.keykeeperMasterPassword?.message ?? null;
  }

  beforeEach(() => {
    audit = mock<AuditService>();
    policy = mock<PolicyService>();
    toast = mock<ToastService>();
    dialog = mock<DialogService>();
    recheck = mock<KeykeeperMasterPasswordRecheck>();
  });

  afterEach(() => TestBed.resetTestingModule());

  /** A signed-in person changing nothing but setting a first master password. */
  const signedIn = (c: InputPasswordComponent) => {
    c.email = EMAIL;
    c.userId = USER;
  };

  describe("the rules, under the field", () => {
    it("says the first problem in the rules' words, and nothing for a good one", () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      expect(component["minPasswordLengthMsg"]).toBe("characterMinimum 15");
      type("owls hum dawn");
      expect(said()).toBe("Use at least 15 characters.");
      type("ana lopez walks home at dawn");
      expect(said()).toBe("Leave your email address out of it.");
      type("PassBundle is where I keep it");
      expect(said()).toBe("Leave the word PassBundle out of it.");
      type("password password");
      expect(said()).toBe(
        "That's too easy to guess. Try a longer sentence that only you would write.",
      );
      type(GOOD);
      expect(said()).toBeNull();
    });

    it("counts the signed-in account's name as easy to guess", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      await new Promise((resolve) => setTimeout(resolve));
      type("quintaviusbellingham1");
      expect(said()).toBe(
        "That's too easy to guess. Try a longer sentence that only you would write.",
      );
      expect(masterPasswordProblem("quintaviusbellingham1", { email: EMAIL })).toBeNull();
    });

    it("uses the email a takeover or an account recovery passes for whose password it is", () => {
      make(InputPasswordFlow.ChangePasswordDelegation, (c) => {
        c.keykeeperAccount = { email: "maria.lopez@example.test", name: "Maria Lopez" };
      });
      type("maria lopez loves the quiet sea");
      expect(said()).toBe("Leave your email address out of it.");
    });

    it("refuses a short password at submit without asking the breach service", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      type("short one");
      expect(await component.submit()).toBeUndefined();
      expect(audit.passwordLeaked).not.toHaveBeenCalled();
      expect(emitted).toEqual([]);
    });
  });

  describe("the breach check", () => {
    it("is always made, and a password in a list is refused under the field", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      audit.passwordLeaked.mockResolvedValue(12);
      type(GOOD);
      expect(await component.submit()).toBeUndefined();
      expect(audit.passwordLeaked).toHaveBeenCalledWith(GOOD);
      expect(said()).toBe("That password is in a list of leaked passwords. Pick another.");
      expect(emitted).toEqual([]);
      // Upstream's dialogs that let someone keep it are gone.
      expect(dialog.openSimpleDialog).not.toHaveBeenCalled();
      expect(recheck.markUnchecked).not.toHaveBeenCalled();
    });

    it("takes the password when the service can't be reached, and asks again at the next unlock", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      audit.passwordLeaked.mockRejectedValue(new PwnedPasswordsUnavailableError());
      type(GOOD);
      const result = await component.submit();
      expect(result?.newPassword).toBe(GOOD);
      expect(result?.keykeeperBreachUnchecked).toBe(true);
      expect(emitted).toHaveLength(1);
      expect(recheck.markUnchecked).toHaveBeenCalledWith(USER);
    });

    it("leaves a new account's mark to the sign-up, which has no account id yet", async () => {
      make(InputPasswordFlow.SetInitialPasswordAccountRegistration, (c) => (c.email = EMAIL));
      audit.passwordLeaked.mockRejectedValue(new PwnedPasswordsUnavailableError());
      type(GOOD);
      const result = await component.submit();
      expect(result?.keykeeperBreachUnchecked).toBe(true);
      expect(recheck.markUnchecked).not.toHaveBeenCalled();
    });

    it("marks nothing when the service answers", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      audit.passwordLeaked.mockResolvedValue(0);
      type(GOOD);
      const result = await component.submit();
      expect(result?.newPassword).toBe(GOOD);
      expect(result?.keykeeperBreachUnchecked).toBeUndefined();
      expect(recheck.markUnchecked).not.toHaveBeenCalled();
    });

    it("checks someone else's new master password too", async () => {
      make(InputPasswordFlow.ChangePasswordDelegation);
      audit.passwordLeaked.mockResolvedValue(1);
      type(GOOD);
      expect(await component.submit()).toBeUndefined();
      expect(said()).toBe("That password is in a list of leaked passwords. Pick another.");
    });
  });

  it("applies the organization's policy on top, first", async () => {
    make(InputPasswordFlow.SetInitialPasswordAuthedUser, (c) => {
      signedIn(c);
      c.masterPasswordPolicyOptions = Object.assign(new MasterPasswordPolicyOptions(), {
        minLength: 20,
      });
    });
    // The hint under the field: the policy's 20, which is more than the rules' 15.
    expect(component["minPasswordLengthMsg"]).toBe("characterMinimum 20");
    policy.evaluateMasterPassword.mockReturnValue(false);
    type(GOOD);
    expect(await component.submit()).toBeUndefined();
    expect(toast.showToast).toHaveBeenCalled();
    expect(audit.passwordLeaked).not.toHaveBeenCalled();
  });

  describe("the guide", () => {
    it("is all of it on a personal sign-up", () => {
      make(InputPasswordFlow.SetInitialPasswordAccountRegistration, (c) => {
        c.email = EMAIL;
        c.keykeeperGuide = "signUp";
      });
      expect(i18n.t(component["keykeeperGuideKey"]!)).toBe(
        "Your master password is the one password we can't reset. Make it a sentence only you would write: at least 15 characters, used nowhere else, and not a quote or a song lyric. Spaces are fine. Next you'll get a recovery code. Keep it somewhere safe, like with your passport.",
      );
    });

    it("is its first three sentences elsewhere", () => {
      make(InputPasswordFlow.ChangePassword, signedIn);
      expect(i18n.t(component["keykeeperGuideKey"]!)).toBe(
        "Your master password is the one password we can't reset. Make it a sentence only you would write: at least 15 characters, used nowhere else, and not a quote or a song lyric. Spaces are fine.",
      );
    });

    it("isn't there when someone sets another person's master password", () => {
      make(InputPasswordFlow.ChangePasswordDelegation);
      expect(component["keykeeperGuideKey"]).toBeNull();
    });
  });

  it("Suggest one puts six words the rules take in both fields, and shows them", () => {
    make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
    expect(form().controls.newPassword.value).toBe("");
    component["keykeeperSuggest"]();
    const suggested = form().controls.newPassword.value;
    // Six words (a few of the list's own have a hyphen, like "t-shirt").
    expect(suggested).toMatch(/^[a-z]+(-[a-z]+){5,}$/);
    expect(form().controls.newPasswordConfirm.value).toBe(suggested);
    expect(said()).toBeNull();
    expect(component["showPassword"]).toBe(true);
  });
});
