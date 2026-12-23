// Keykeeper: integration tests for personal and business sign-up flows through
// RegistrationFinishComponent and DefaultRegistrationFinishService (DESIGN.md,
// "Strict: no way back (D54)" and "The recovery code (D47.1)").

import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { By } from "@angular/platform-browser";
import { ActivatedRoute, Params, Router } from "@angular/router";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { PremiumInterestStateService } from "@bitwarden/angular/billing/services/premium-interest/premium-interest-state.service.abstraction";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { MasterPasswordPolicyOptions } from "@bitwarden/common/admin-console/models/domain/master-password-policy-options";
import { AccountApiService } from "@bitwarden/common/auth/abstractions/account-api.service";
import { DeepLinkRedirectService } from "@bitwarden/common/auth/deep-link-redirect";
import { RegisterFinishRequest } from "@bitwarden/common/auth/models/request/registration/register-finish.request";
import {
  DirectOrganizationInvite,
  OpenOrganizationInvite,
  OrganizationInviteService,
} from "@bitwarden/common/auth/organization-invite";
import { MasterPasswordServiceAbstraction } from "@bitwarden/common/key-management/master-password/abstractions/master-password.service.abstraction";
import {
  MasterKeyWrappedUserKey,
  MasterPasswordAuthenticationData,
  MasterPasswordAuthenticationHash,
  MasterPasswordSalt,
  MasterPasswordUnlockData,
} from "@bitwarden/common/key-management/master-password/types/master-password.types";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { SdkService } from "@bitwarden/common/platform/abstractions/sdk/sdk.service";
import { ValidationService } from "@bitwarden/common/platform/abstractions/validation.service";
import { UserId } from "@bitwarden/common/types/guid";
import { MasterKey, UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import { AnonLayoutWrapperDataService, ToastService } from "@bitwarden/components";
import {
  openRecoveryWrap,
  recoveryCodeSecrets,
  recoveryProofHash,
  wrapUserKey,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  DEFAULT_KDF_CONFIG,
  EncString,
  EncryptService,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { LoginStrategyServiceAbstraction, LoginSuccessHandlerService } from "../../../common";
import {
  InputPasswordComponent,
  InputPasswordFlow,
} from "../../input-password/input-password.component";
import { PasswordInputResult } from "../../input-password/password-input-result";
import { KeykeeperSecondStepHandoff } from "../../two-step/keykeeper-second-step-handoff";
import { KeykeeperRecoveryStepsService } from "../keykeeper-recovery-steps";

import { DefaultRegistrationFinishService } from "./default-registration-finish.service";
import {
  RegistrationFinishComponent,
  RegistrationFinishViewState,
} from "./registration-finish.component";
import { RegistrationFinishService } from "./registration-finish.service";

type BrandMessageEntry = {
  message: string;
  placeholders?: Record<string, { content: string }>;
};
const MESSAGES = brandMessages as unknown as Record<string, BrandMessageEntry>;

function translate(key: string, ...args: string[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  if (entry.placeholders) {
    for (const [name, placeholder] of Object.entries(entry.placeholders)) {
      const index = Number(placeholder.content.replace("$", "")) - 1;
      text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), args[index] ?? "");
    }
  }
  return text;
}

@Component({
  selector: "auth-input-password",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  template: `
    <input data-testid="stub-password-input" [formControl]="typedPassword" />
    <button type="button" data-testid="stub-password-submit" (click)="submit()">
      Create account
    </button>
  `,
})
class StubInputPasswordComponent {
  readonly email = input<string | undefined>();
  readonly keykeeperAccount = input<unknown>();
  readonly keykeeperGuide = input<unknown>();
  readonly flow = input<InputPasswordFlow | undefined>();
  readonly masterPasswordPolicyOptions = input<MasterPasswordPolicyOptions | null | undefined>();
  readonly loading = input<boolean>(false);
  readonly primaryButtonText = input<unknown>();
  readonly onPasswordFormSubmit = output<PasswordInputResult>();

  typedPassword = new FormControl("seven owls hum softly at dawn", { nonNullable: true });

  submit(): void {
    this.onPasswordFormSubmit.emit({
      newPassword: this.typedPassword.value,
      salt: (this.email() ?? "ana@example.test") as MasterPasswordSalt,
      kdfConfig: DEFAULT_KDF_CONFIG,
      newPasswordHint: "",
    });
  }
}

describe("RegistrationFinishComponent personal and business sign-up recovery steps", () => {
  let fixture: ComponentFixture<RegistrationFinishComponent>;
  let accountApiService: MockProxy<AccountApiService>;
  let apiService: MockProxy<ApiService>;
  let organizationInviteService: MockProxy<OrganizationInviteService>;
  let validationService: MockProxy<ValidationService>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let router: MockProxy<Router>;
  let legacyCompatKeyService: MockProxy<LegacyCompatKeyService>;
  let recoveryStepsService: KeykeeperRecoveryStepsService;
  let secondStepHandoff: KeykeeperSecondStepHandoff;
  let stretchedMasterKeyBytes: Uint8Array;

  const EMAIL = "ana@example.test";
  const TOKEN = "verify-token";
  const USER_ID = "user-ana" as UserId;

  const el = () => fixture.nativeElement as HTMLElement;
  const textOf = (node: Element | null) => node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

  async function settle(until?: () => boolean) {
    for (let i = 0; i < 60; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const loadingCode = el().querySelector('[data-testid="keykeeper-recovery-code-loading"]');
      if (
        loadingCode == null &&
        !fixture.componentInstance.submitting &&
        (until == null ? i > 0 : until())
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    fixture.detectChanges();
  }

  async function createComponent(
    queryParams: Params = { email: EMAIL, token: TOKEN },
    orgInvite: DirectOrganizationInvite | OpenOrganizationInvite | null = null,
  ) {
    accountApiService = mock<AccountApiService>();
    accountApiService.registerFinish.mockResolvedValue();
    apiService = mock<ApiService>();
    apiService.send.mockResolvedValue({ keykeeper: { sendsEmail: true } });
    organizationInviteService = mock<OrganizationInviteService>();
    organizationInviteService.getOrganizationInvite.mockResolvedValue(orgInvite);
    validationService = mock<ValidationService>();
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    loginStrategyService.logIn.mockResolvedValue({
      userId: USER_ID,
      masterPassword: "seven owls hum softly at dawn",
    } as never);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);

    const logService = mock<LogService>();
    const encryptService = mock<EncryptService>();
    encryptService.encryptBytes.mockResolvedValue(
      new EncString("2.hybridIv==|hybridPriv==|hybridMac=="),
    );

    stretchedMasterKeyBytes = globalThis.crypto.getRandomValues(new Uint8Array(64));
    const masterKeyUsed = new SymmetricCryptoKey(stretchedMasterKeyBytes) as MasterKey;
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    legacyCompatKeyService.makeMasterKey.mockResolvedValue(masterKeyUsed);
    legacyCompatKeyService.makeUserKey.mockImplementation(async (mk: MasterKey) => {
      const rawUserKey = globalThis.crypto.getRandomValues(new Uint8Array(64));
      const userKey = new SymmetricCryptoKey(rawUserKey) as UserKey;
      const wrapped = new EncString(await wrapUserKey(rawUserKey, mk.toEncoded()));
      return [userKey, wrapped];
    });
    legacyCompatKeyService.makeKeyPair.mockResolvedValue([
      "rsaPublicKey",
      new EncString("2.rsaIv==|rsaPriv==|rsaMac=="),
    ]);

    const masterPasswordService = mock<MasterPasswordServiceAbstraction>();
    masterPasswordService.makeMasterPasswordAuthenticationData.mockResolvedValue({
      salt: EMAIL as MasterPasswordSalt,
      kdf: DEFAULT_KDF_CONFIG,
      masterPasswordAuthenticationHash: "authHash" as MasterPasswordAuthenticationHash,
    } as MasterPasswordAuthenticationData);
    masterPasswordService.makeMasterPasswordUnlockData.mockImplementation(
      async (_password, kdf, salt, userKey) => {
        const wrapped = await wrapUserKey(userKey.toEncoded(), stretchedMasterKeyBytes);
        return new MasterPasswordUnlockData(salt, kdf, wrapped as MasterKeyWrappedUserKey);
      },
    );

    const configService = mock<ConfigService>();
    configService.getFeatureFlag.mockResolvedValue(false);
    const sdkService = mock<SdkService>();

    const registrationFinishService = new DefaultRegistrationFinishService(
      legacyCompatKeyService,
      accountApiService,
      masterPasswordService,
      configService,
      sdkService,
      encryptService,
    );

    await TestBed.configureTestingModule({
      imports: [RegistrationFinishComponent],
      providers: [
        KeykeeperRecoveryStepsService,
        KeykeeperSecondStepHandoff,
        { provide: MasterPasswordServiceAbstraction, useValue: masterPasswordService },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject(queryParams) } },
        { provide: Router, useValue: router },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: I18nService, useValue: { t: translate } },
        { provide: RegistrationFinishService, useValue: registrationFinishService },
        { provide: ValidationService, useValue: validationService },
        { provide: AccountApiService, useValue: accountApiService },
        { provide: ApiService, useValue: apiService },
        { provide: LegacyCompatKeyService, useValue: legacyCompatKeyService },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: new BehaviorSubject({
              getWebVaultUrl: () => "https://vault.example.test",
            } as unknown as Environment),
          },
        },
        { provide: LoginStrategyServiceAbstraction, useValue: loginStrategyService },
        { provide: LogService, useValue: logService },
        { provide: AnonLayoutWrapperDataService, useValue: mock<AnonLayoutWrapperDataService>() },
        { provide: LoginSuccessHandlerService, useValue: mock<LoginSuccessHandlerService>() },
        { provide: PremiumInterestStateService, useValue: mock<PremiumInterestStateService>() },
        { provide: DeepLinkRedirectService, useValue: mock<DeepLinkRedirectService>() },
        { provide: OrganizationInviteService, useValue: organizationInviteService },
      ],
    })
      .overrideComponent(RegistrationFinishComponent, {
        remove: { imports: [InputPasswordComponent] },
        add: { imports: [StubInputPasswordComponent] },
      })
      .compileComponents();

    recoveryStepsService = TestBed.inject(KeykeeperRecoveryStepsService);
    secondStepHandoff = TestBed.inject(KeykeeperSecondStepHandoff);
    fixture = TestBed.createComponent(RegistrationFinishComponent);
    await settle(
      () => fixture.componentInstance["viewState"]() !== RegistrationFinishViewState.Loading,
    );
  }

  afterEach(() => TestBed.resetTestingModule());

  // The guide (DESIGN.md, "Master password rules (D47.3)"): all of it on a
  // personal sign-up, where choosing what happens if it's forgotten comes
  // next; its first three sentences on a business one, which has no such step.
  describe("the guide above the master password", () => {
    const guide = () =>
      (
        fixture.debugElement.query(By.directive(StubInputPasswordComponent))
          .componentInstance as StubInputPasswordComponent
      ).keykeeperGuide();

    it("is all of it on a personal sign-up", async () => {
      await createComponent({ email: EMAIL, token: TOKEN });

      expect(guide()).toBe("signUp");
    });

    it("is its first three sentences on an organization's invitation", async () => {
      await createComponent(
        { email: EMAIL },
        new DirectOrganizationInvite({
          organizationId: "org-1",
          organizationUserId: "org-user-1",
          token: "org-token",
          email: EMAIL,
          organizationName: "Acme Corp",
          initOrganization: false,
          orgUserHasExistingUser: false,
        }),
      );

      expect(guide()).toBe("elsewhere");
    });

    it("is its first three sentences on a provider's invitation", async () => {
      await createComponent({
        email: EMAIL,
        providerInviteToken: "provider-token",
        providerUserId: "provider-user-1",
      });

      expect(guide()).toBe("elsewhere");
    });
  });

  it("keeps what was typed in the master password form when clicking Back from step A", async () => {
    await createComponent();

    const passwordInput = el().querySelector<HTMLInputElement>(
      '[data-testid="stub-password-input"]',
    )!;
    passwordInput.value = "quiet cedar trees bend in wind";
    passwordInput.dispatchEvent(new Event("input"));
    fixture.detectChanges();

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle();

    expect(accountApiService.registerFinish).not.toHaveBeenCalled();
    expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).not.toBeNull();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-back"]')!
      .click();
    await settle();

    expect(el().querySelector<HTMLInputElement>('[data-testid="stub-password-input"]')!.value).toBe(
      "quiet cedar trees bend in wind",
    );
  });

  it("with Strict, makes no recovery code and sends keykeeperStrict: true with no proof hash or wrap", async () => {
    await createComponent();

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle();

    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-strict"]')!.click();
    fixture.detectChanges();
    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-strict-ack"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

    expect(legacyCompatKeyService.makeUserKey).toHaveBeenCalledTimes(1);
    expect(accountApiService.registerFinish).toHaveBeenCalledTimes(1);
    const request = accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;
    expect(request.keykeeperStrict).toBe(true);
    expect("keykeeperRecoveryCodeProofHash" in request).toBe(false);
    expect("keykeeperRecoveryCodeWrap" in request).toBe(false);
    expect(secondStepHandoff.get()).toEqual({
      userId: USER_ID,
      masterPasswordHash: "authHash",
      strict: true,
    });
    expect(sessionStorage.getItem("keykeeper.setupImport")).toBe("1");
    expect(router.navigate).toHaveBeenCalledWith(["/keykeeper/second-step"]);
  });

  it("never sends a recovery code shown before going back to pick Strict", async () => {
    await createComponent();

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle();

    // Pick Keep to make and show a recovery code.
    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-keep"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    await settle(() => recoveryStepsService.getPreparedCode() != null);
    const shownUserKey = recoveryStepsService.getPreparedCode()!.userKey;

    // Go back and pick Strict instead.
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-back"]')!.click();
    fixture.detectChanges();
    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-strict"]')!.click();
    fixture.detectChanges();
    expect(recoveryStepsService.getPreparedCode()).toBeNull();

    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-strict-ack"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

    const request = accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;
    expect(request.keykeeperStrict).toBe(true);
    expect("keykeeperRecoveryCodeProofHash" in request).toBe(false);
    expect("keykeeperRecoveryCodeWrap" in request).toBe(false);

    // And the account's user key is a newly made one, not the discarded code's user key.
    const openedAccountKey = await openRecoveryWrap(
      request.masterPasswordUnlock.masterKeyWrappedUserKey,
      stretchedMasterKeyBytes,
    );
    expect("userKey" in openedAccountKey && openedAccountKey.userKey).not.toEqual(
      shownUserKey.toEncoded(),
    );
  });

  it("with Keep, sends the shown code's proof hash and wrap that opens to the exact user key encrypted in masterPasswordUnlock", async () => {
    await createComponent();

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle();

    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-keep"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    await settle(() => recoveryStepsService.getPreparedCode() != null);

    // Read the 12 words directly from the DOM sheet as shown to the person.
    const shownWords = [
      ...el().querySelectorAll('[data-testid="keykeeper-recovery-code-word"]'),
    ].map((item) => textOf(item).replace(/^\d+\./, ""));
    expect(shownWords).toHaveLength(12);

    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-recovery-code-saved"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
      .click();
    fixture.detectChanges();

    const prompt = textOf(
      el().querySelector('[data-testid="keykeeper-recovery-code-check-prompt"]'),
    );
    const match = /^Type word (\d+) and word (\d+) from your sheet$/.exec(prompt)!;
    const pos1 = Number(match[1]);
    const pos2 = Number(match[2]);

    const firstInput = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-first-word"]',
    )!;
    const secondInput = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-second-word"]',
    )!;
    firstInput.value = shownWords[pos1 - 1];
    firstInput.dispatchEvent(new Event("input"));
    secondInput.value = shownWords[pos2 - 1];
    secondInput.dispatchEvent(new Event("input"));
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

    // Once the account is made, the code and user key are dropped from memory,
    // and personal sign-up moves on to /keykeeper/second-step with only the server hash.
    expect(recoveryStepsService.getPreparedCode()).toBeNull();
    expect(secondStepHandoff.get()).toEqual({
      userId: USER_ID,
      masterPasswordHash: "authHash",
      strict: false,
    });
    expect(router.navigate).toHaveBeenCalledWith(["/keykeeper/second-step"]);

    expect(accountApiService.registerFinish).toHaveBeenCalledTimes(1);
    const request = accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;
    expect("keykeeperStrict" in request).toBe(false);
    expect(request.keykeeperRecoveryCodeProofHash).toBeDefined();
    expect(request.keykeeperRecoveryCodeWrap).toBeDefined();

    // Verify the proof hash and open the wrap using the 12 words shown on the sheet.
    const secrets = await recoveryCodeSecrets(shownWords.join(" "));
    await expect(recoveryProofHash(secrets.proof)).resolves.toBe(
      request.keykeeperRecoveryCodeProofHash,
    );
    const opened = await openRecoveryWrap(request.keykeeperRecoveryCodeWrap!, secrets.wrapKey);
    expect("userKey" in opened).toBe(true);

    // Decrypt the registration request's master-key-wrapped user key and check the bytes match.
    const unwrappedAccountUserKey = await openRecoveryWrap(
      request.masterPasswordUnlock.masterKeyWrappedUserKey,
      stretchedMasterKeyBytes,
    );
    expect("userKey" in opened && "userKey" in unwrappedAccountUserKey).toBe(true);
    expect("userKey" in opened && opened.userKey).toEqual(
      "userKey" in unwrappedAccountUserKey && unwrappedAccountUserKey.userKey,
    );
  });

  it("shows server errors on the current step and keeps the person's choice and code so they can retry", async () => {
    await createComponent();
    const refusal = new Error("Rate limited");
    accountApiService.registerFinish.mockRejectedValueOnce(refusal);

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle();

    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-keep"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    await settle(() => recoveryStepsService.getPreparedCode() != null);

    const firstCode = recoveryStepsService.getPreparedCode()!;
    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-recovery-code-saved"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
      .click();
    fixture.detectChanges();

    const prompt = textOf(
      el().querySelector('[data-testid="keykeeper-recovery-code-check-prompt"]'),
    );
    const match = /^Type word (\d+) and word (\d+) from your sheet$/.exec(prompt)!;
    const firstInput = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-first-word"]',
    )!;
    const secondInput = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-second-word"]',
    )!;
    firstInput.value = firstCode.words[Number(match[1]) - 1];
    firstInput.dispatchEvent(new Event("input"));
    secondInput.value = firstCode.words[Number(match[2]) - 1];
    secondInput.dispatchEvent(new Event("input"));
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    await settle(() => validationService.showError.mock.calls.length === 1);

    expect(validationService.showError).toHaveBeenCalledWith(refusal);
    expect(recoveryStepsService.getPreparedCode()).toBe(firstCode);

    // Retry succeeds with the same recovery code.
    accountApiService.registerFinish.mockResolvedValueOnce();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 2);

    expect(accountApiService.registerFinish).toHaveBeenCalledTimes(2);
    const retried = accountApiService.registerFinish.mock.calls[1][0] as RegisterFinishRequest;
    expect(retried.keykeeperRecoveryCodeProofHash).toBe(firstCode.proofHash);
    expect(recoveryStepsService.getPreparedCode()).toBeNull();
  });

  it.each([
    [
      "an emergency access invitation",
      {
        email: EMAIL,
        acceptEmergencyAccessInviteToken: "ea-token",
        emergencyAccessId: "ea-id",
      },
    ],
    [
      "a sponsored family plan invitation",
      {
        email: EMAIL,
        orgSponsoredFreeFamilyPlanToken: "family-token",
      },
    ],
  ])("treats %s as a personal sign-up and shows step A", async (_, queryParams) => {
    await createComponent(queryParams);

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle();

    expect(fixture.componentInstance["viewState"]()).toBe(
      RegistrationFinishViewState.RecoverySteps,
    );
    expect(accountApiService.registerFinish).not.toHaveBeenCalled();
  });

  it("shows no recovery step and sends no recovery or Strict fields for a direct organization invitation", async () => {
    const directInvite = new DirectOrganizationInvite({
      organizationId: "org-1",
      organizationUserId: "org-user-1",
      token: "org-token",
      email: EMAIL,
      organizationName: "Acme Corp",
      initOrganization: false,
      orgUserHasExistingUser: false,
    });
    await createComponent({ email: EMAIL }, directInvite);

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

    expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).toBeNull();
    expect(accountApiService.registerFinish).toHaveBeenCalledTimes(1);
    const request = accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;
    expect("keykeeperRecoveryCodeProofHash" in request).toBe(false);
    expect("keykeeperRecoveryCodeWrap" in request).toBe(false);
    expect("keykeeperStrict" in request).toBe(false);
    expect(secondStepHandoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it("shows no recovery step and sends no recovery or Strict fields for an open organization invitation", async () => {
    const openInvite = new OpenOrganizationInvite({
      organizationId: "00000000-0000-0000-0000-000000000010",
      inviteLinkCode: "00000000-0000-0000-0000-000000000011",
      inviteKey: "invite-key",
      organizationName: "Acme Open",
    });
    await createComponent({ email: EMAIL, token: TOKEN }, openInvite);

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

    expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).toBeNull();
    expect(accountApiService.registerFinish).toHaveBeenCalledTimes(1);
    const request = accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;
    expect("keykeeperRecoveryCodeProofHash" in request).toBe(false);
    expect("keykeeperRecoveryCodeWrap" in request).toBe(false);
    expect("keykeeperStrict" in request).toBe(false);
    expect(secondStepHandoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });

  it("shows no recovery step and sends no recovery or Strict fields for a provider invitation", async () => {
    await createComponent({
      email: EMAIL,
      providerInviteToken: "provider-token",
      providerUserId: "provider-user-1",
    });

    el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

    expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).toBeNull();
    expect(accountApiService.registerFinish).toHaveBeenCalledTimes(1);
    const request = accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest;
    expect("keykeeperRecoveryCodeProofHash" in request).toBe(false);
    expect("keykeeperRecoveryCodeWrap" in request).toBe(false);
    expect("keykeeperStrict" in request).toBe(false);
    expect(secondStepHandoff.get()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
  });
});
