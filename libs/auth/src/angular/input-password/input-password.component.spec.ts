// Keykeeper: the master password rules in upstream's input password component
// (DESIGN.md, "Master password rules (D47.3)"), which every screen that sets or
// changes a master password uses: the rules under the field, the breach check
// always made (a match refused, a check that couldn't be made taken and asked
// again at the next unlock), the organization's policy on top, the guide, and
// Suggest one. The component is made without its template.

import { ChangeDetectorRef, DestroyRef, SimpleChange } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { FormBuilder } from "@angular/forms";
import { mock, MockProxy } from "jest-mock-extended";
import { of } from "rxjs";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { DefaultPolicyService } from "@bitwarden/common/admin-console/services/policy/default-policy.service";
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
    });

    it("takes the password when the service can't be reached, and leaves the mark to the page that saves it", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      audit.passwordLeaked.mockRejectedValue(new PwnedPasswordsUnavailableError());
      type(GOOD);
      const result = await component.submit();
      expect(result?.newPassword).toBe(GOOD);
      expect(result?.keykeeperBreachUnchecked).toBe(true);
      expect(emitted).toHaveLength(1);
      // Nothing is kept before the server has the password.
      expect(recheck.committed).not.toHaveBeenCalled();
    });

    it("says it was checked when the service answers", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      audit.passwordLeaked.mockResolvedValue(0);
      type(GOOD);
      const result = await component.submit();
      expect(result?.newPassword).toBe(GOOD);
      expect(result?.keykeeperBreachUnchecked).toBe(false);
    });

    it("lets go of an answer about a password the fields no longer have", async () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, signedIn);
      let answer!: (seen: number) => void;
      audit.passwordLeaked.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      type(GOOD);
      const submitting = component.submit();
      // "Suggest one" waits while the submit does.
      component["keykeeperSuggest"]();
      expect(form().controls.newPassword.value).toBe(GOOD);
      // Typed over meanwhile: the late answer is let go, clean or not.
      const OTHER = "correct horse battery staple 42";
      type(OTHER);
      expect(said()).toBeNull();
      answer(0);
      expect(await submitting).toBeUndefined();
      expect(emitted).toEqual([]);
      // A match for the one submitted never lands on the one typed since.
      audit.passwordLeaked.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const again = component.submit();
      type(GOOD);
      answer(7);
      expect(await again).toBeUndefined();
      expect(audit.passwordLeaked).toHaveBeenLastCalledWith(OTHER);
      expect(said()).toBeNull();
      expect(emitted).toEqual([]);
    });

    it("refuses someone else's new master password when the service can't answer, and saves nothing", async () => {
      make(InputPasswordFlow.ChangePasswordDelegation);
      audit.passwordLeaked.mockRejectedValueOnce(new PwnedPasswordsUnavailableError());
      type(GOOD);
      expect(await component.submit()).toBeUndefined();
      expect(said()).toBe(
        "We couldn't check this password against leaked passwords, so nothing was saved. Try again in a moment.",
      );
      expect(emitted).toEqual([]);
      // In a moment, it answers: Save again, nothing retyped, asks again.
      audit.passwordLeaked.mockResolvedValueOnce(0);
      expect((await component.submit())?.newPassword).toBe(GOOD);
      expect(audit.passwordLeaked).toHaveBeenCalledTimes(2);
      expect(emitted).toHaveLength(1);
      expect(said()).toBeNull();
    });

    it("refuses every time the service can't answer, however often Save is pressed", async () => {
      make(InputPasswordFlow.ChangePasswordDelegation);
      audit.passwordLeaked.mockRejectedValue(new PwnedPasswordsUnavailableError());
      type(GOOD);
      for (let i = 0; i < 3; i++) {
        expect(await component.submit()).toBeUndefined();
      }
      expect(audit.passwordLeaked).toHaveBeenCalledTimes(3);
      expect(emitted).toEqual([]);
      // A password the rules refuse is still refused before anything is asked.
      type("short");
      expect(await component.submit()).toBeUndefined();
      expect(audit.passwordLeaked).toHaveBeenCalledTimes(3);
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
    it("is the same text at sign-up, for a first master password, and changing it", () => {
      for (const flow of [
        InputPasswordFlow.SetInitialPasswordAccountRegistration,
        InputPasswordFlow.SetInitialPasswordAuthedUser,
        InputPasswordFlow.ChangePassword,
        InputPasswordFlow.ChangePasswordWithOptionalUserKeyRotation,
      ]) {
        TestBed.resetTestingModule();
        make(flow, signedIn);
        expect(i18n.t(component["keykeeperGuideKey"]!)).toBe(
          "Long beats complicated. Write a sentence or phrase only you would think of, at least 15 characters. Spaces are fine. We can't reset it, so make it one you'll remember.",
        );
      }
    });

    const guide = () => i18n.t(component["keykeeperGuideKey"]!, component["keykeeperFewest"]);

    it("says only that PassBundle can't reset it to someone whose organization could", () => {
      make(InputPasswordFlow.SetInitialPasswordAccountRegistration, (c) => {
        c.keykeeperOrganizationResets = true;
      });
      expect(guide()).toBe(
        "Long beats complicated. Write a sentence or phrase only you would think of, at least 15 characters. Spaces are fine. PassBundle can't reset it, so make it one you'll remember.",
      );
    });

    it("asks for the policy's length where that's more than the rules'", () => {
      make(InputPasswordFlow.SetInitialPasswordAuthedUser, (c) => {
        signedIn(c);
        c.masterPasswordPolicyOptions = Object.assign(new MasterPasswordPolicyOptions(), {
          minLength: 20,
        });
      });
      expect(guide()).toContain("at least 20 characters");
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

  it("shows the suggested master password, never the current one", () => {
    make(InputPasswordFlow.ChangePassword, signedIn);
    component["keykeeperSuggest"]();
    expect(component["showPassword"]).toBe(true);
    expect(component["showCurrentPassword"]).toBe(false);
  });

  it("reads the account's name for the rules when a sign-up gives it, whenever it arrives", () => {
    const NAMED = "quintaviusbellingham1";
    make(
      InputPasswordFlow.SetInitialPasswordAccountRegistration,
      (c) => (c.email = "ana@example.test"),
    );
    type(NAMED);
    expect(said()).toBeNull();
    component.keykeeperAccount = { email: "ana@example.test", name: "Quintavius Bellingham" };
    component.ngOnChanges({
      keykeeperAccount: new SimpleChange(undefined, component.keykeeperAccount, false),
    });
    expect(said()).toBe(
      "That's too easy to guess. Try a longer sentence that only you would write.",
    );
  });

  describe("a sign-up's name that arrives while the breach service is asked", () => {
    const NAMED = "quintaviusbellingham1";
    const NAME = "Quintavius Bellingham";
    const TAKEN_EITHER_WAY = GOOD;

    async function nameArrivesDuring(password: string) {
      make(
        InputPasswordFlow.SetInitialPasswordAccountRegistration,
        (c) => (c.email = "ana@example.test"),
      );
      let answer!: (seen: number) => void;
      audit.passwordLeaked.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      type(password);
      expect(said()).toBeNull();
      const submitting = component.submit();
      component.keykeeperAccount = { email: "ana@example.test", name: NAME };
      component.ngOnChanges({
        keykeeperAccount: new SimpleChange(undefined, component.keykeeperAccount, false),
      });
      answer(0);
      return await submitting;
    }

    it("stops a password the rules refuse for that name: nothing is emitted", async () => {
      // The vectors: taken without the name, refused with it.
      expect(masterPasswordProblem(NAMED, { email: "ana@example.test" })).toBeNull();
      expect(
        masterPasswordProblem(NAMED, { email: "ana@example.test", name: NAME }),
      ).not.toBeNull();
      expect(await nameArrivesDuring(NAMED)).toBeUndefined();
      expect(emitted).toEqual([]);
      expect(said()).toBe(
        "That's too easy to guess. Try a longer sentence that only you would write.",
      );
    });

    it("still takes one the rules take either way", async () => {
      expect((await nameArrivesDuring(TAKEN_EITHER_WAY))?.newPassword).toBe(TAKEN_EITHER_WAY);
      expect(emitted).toHaveLength(1);
    });

    it("stops it however the name gets there, even with no change notice", async () => {
      make(
        InputPasswordFlow.SetInitialPasswordAccountRegistration,
        (c) => (c.email = "ana@example.test"),
      );
      let answer!: (seen: number) => void;
      audit.passwordLeaked.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      type(NAMED);
      const submitting = component.submit();
      component.keykeeperAccount = { email: "ana@example.test", name: NAME };
      answer(0);
      expect(await submitting).toBeUndefined();
      expect(emitted).toEqual([]);
    });
  });

  it("suggests one the organization's policy takes, as its own check reads it", () => {
    make(InputPasswordFlow.SetInitialPasswordAuthedUser, (c) => {
      signedIn(c);
      c.masterPasswordPolicyOptions = Object.assign(new MasterPasswordPolicyOptions(), {
        minLength: 30,
        requireUpper: true,
        requireNumbers: true,
        requireSpecial: true,
      });
    });
    component["keykeeperSuggest"]();
    const suggested = form().controls.newPassword.value;
    expect(
      DefaultPolicyService.prototype.evaluateMasterPassword.call(
        null,
        4,
        suggested,
        component.masterPasswordPolicyOptions,
      ),
    ).toBe(true);
    expect(said()).toBeNull();
  });
});
