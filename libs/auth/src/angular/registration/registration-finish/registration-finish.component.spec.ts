// Keykeeper: integration tests for personal and business sign-up flows through
// RegistrationFinishComponent and DefaultRegistrationFinishService (DESIGN.md,
// "Strict: no way back (D54)" and "The recovery code (D47.1)").

import { ChangeDetectionStrategy, Component, input, output } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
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
import { ErrorResponse } from "@bitwarden/common/models/response/error.response";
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
import { KeykeeperInvitation } from "../keykeeper-invitation";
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
    <span data-testid="stub-organization-resets">{{ keykeeperOrganizationResets() }}</span>
    <input data-testid="stub-password-input" [formControl]="typedPassword" />
    <button type="button" data-testid="stub-password-submit" (click)="submit()">
      Create account
    </button>
  `,
})
class StubInputPasswordComponent {
  readonly email = input<string | undefined>();
  readonly keykeeperAccount = input<unknown>();
  readonly keykeeperOrganizationResets = input<boolean>(false);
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

/** An invitation, a refusal, or no answer at all. */
type AboutAnswer = Partial<KeykeeperInvitation> | ErrorResponse | Error | null;

describe("RegistrationFinishComponent personal and business sign-up recovery steps", () => {
  let fixture: ComponentFixture<RegistrationFinishComponent>;
  let accountApiService: MockProxy<AccountApiService>;
  let apiService: MockProxy<ApiService>;
  let organizationInviteService: MockProxy<OrganizationInviteService>;
  let validationService: MockProxy<ValidationService>;
  let loginStrategyService: MockProxy<LoginStrategyServiceAbstraction>;
  let router: MockProxy<Router>;
  let legacyCompatKeyService: MockProxy<LegacyCompatKeyService>;
  let anonLayoutData: MockProxy<AnonLayoutWrapperDataService>;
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
    /** What the server says of the invitation's token, or its refusal; for a list, each time it's asked. */
    about: AboutAnswer | AboutAnswer[] = null,
  ) {
    const answers = Array.isArray(about) ? [...about] : [about];
    accountApiService = mock<AccountApiService>();
    accountApiService.registerFinish.mockResolvedValue();
    apiService = mock<ApiService>();
    apiService.send.mockImplementation(async (_method, path) => {
      if (path !== "/keykeeper/invitations/about") {
        return { keykeeper: { sendsEmail: true } };
      }
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error || answer instanceof ErrorResponse) {
        throw answer;
      }
      return answer;
    });
    organizationInviteService = mock<OrganizationInviteService>();
    organizationInviteService.getOrganizationInvite.mockResolvedValue(orgInvite);
    organizationInviteService.clearOrganizationInvite.mockImplementation(async () => {
      organizationInviteService.getOrganizationInvite.mockResolvedValue(null);
    });
    validationService = mock<ValidationService>();
    loginStrategyService = mock<LoginStrategyServiceAbstraction>();
    loginStrategyService.logIn.mockResolvedValue({
      userId: USER_ID,
      masterPassword: "seven owls hum softly at dawn",
    } as never);
    router = mock<Router>();
    router.navigate.mockResolvedValue(true);

    anonLayoutData = mock<AnonLayoutWrapperDataService>();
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
        { provide: AnonLayoutWrapperDataService, useValue: anonLayoutData },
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
    await createComponent({ email: EMAIL }, directInvite, {
      kind: "organization",
      from: "Acme Corp",
      email: EMAIL,
      organizationId: "org-1",
      memberId: "org-user-1",
      hasAccount: false,
      signInWith: null,
      recoverySteps: false,
      resetBy: null,
      strict: false,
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

  // Keykeeper: what an emailed invitation is comes from the server, which
  // signed its token (DESIGN.md, "An invitation from the server's operator").
  describe("from an emailed invitation", () => {
    const FAKE_ID = "00000000-0000-0000-0000-000000000000";
    const invite = (over: Partial<DirectOrganizationInvite> = {}) =>
      new DirectOrganizationInvite({
        organizationId: "org-1",
        organizationUserId: "org-user-1",
        token: "invite-token",
        email: EMAIL,
        organizationName: "Harbor Dental",
        initOrganization: false,
        orgUserHasExistingUser: false,
        ...over,
      });
    const operators = () => invite({ organizationId: FAKE_ID, organizationUserId: FAKE_ID });
    const said = (over: Partial<KeykeeperInvitation> = {}): Partial<KeykeeperInvitation> => ({
      kind: "organization",
      from: "Harbor Dental",
      email: EMAIL,
      organizationId: "org-1",
      memberId: "org-user-1",
      hasAccount: false,
      signInWith: null,
      recoverySteps: false,
      resetBy: null,
      strict: false,
      ...over,
    });
    const saidOperators = (over: Partial<KeykeeperInvitation> = {}) =>
      said({
        kind: "server",
        from: "Harbor Print Vault",
        organizationId: FAKE_ID,
        memberId: FAKE_ID,
        recoverySteps: true,
        ...over,
      });
    const ended = () => new ErrorResponse({ message: "ended" }, 400);

    const submit = () =>
      el().querySelector<HTMLButtonElement>('[data-testid="stub-password-submit"]')!.click();
    const forgotten = () => el().querySelector('[data-testid="keykeeper-if-forgotten"]');
    const nameInput = () =>
      el().querySelector<HTMLInputElement>('[data-testid="keykeeper-sign-up-name"]');
    const lastTitles = () => anonLayoutData.setAnonLayoutWrapperData.mock.lastCall?.[0];
    const sent = () =>
      accountApiService.registerFinish.mock.calls[0][0] as RegisterFinishRequest & {
        keykeeperName?: string;
      };

    async function pickStrict() {
      el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-strict"]')!.click();
      fixture.detectChanges();
      el().querySelector<HTMLInputElement>('[data-testid="keykeeper-strict-ack"]')!.click();
      fixture.detectChanges();
      el()
        .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
        .click();
      await settle(() => accountApiService.registerFinish.mock.calls.length === 1);
    }

    it("shows the operator's invitation the recovery steps and the second step, and joins nothing", async () => {
      await createComponent({ email: EMAIL }, operators(), saidOperators());

      expect(apiService.send).toHaveBeenCalledWith(
        "POST",
        "/keykeeper/invitations/about",
        { token: "invite-token" },
        false,
        true,
      );
      expect(lastTitles()?.pageTitle).toEqual({
        key: "keykeeperYourInvitationTo",
        placeholders: ["Harbor Print Vault"],
      });
      expect(forgotten()).toBeNull();

      submit();
      await settle();
      expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).not.toBeNull();
      expect(accountApiService.registerFinish).not.toHaveBeenCalled();

      await pickStrict();
      expect(sent().keykeeperStrict).toBe(true);
      expect(organizationInviteService.clearOrganizationInvite).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(["/keykeeper/second-step"]);
    });

    it("goes by what the server says, not by the ids in the link", async () => {
      // An organization's invitation, its link edited to look like the operator's.
      await createComponent({ email: EMAIL }, operators(), said());
      submit();
      await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

      expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).toBeNull();
      expect(organizationInviteService.clearOrganizationInvite).not.toHaveBeenCalled();
    });

    it("comes Back from the recovery steps to its own title", async () => {
      await createComponent({ email: EMAIL }, operators(), saidOperators());
      submit();
      await settle();
      el()
        .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-back"]')!
        .click();
      await settle();

      expect(lastTitles()?.pageTitle).toEqual({
        key: "keykeeperYourInvitationTo",
        placeholders: ["Harbor Print Vault"],
      });
    });

    it("shows a family's invitation the recovery steps, and keeps it to join with", async () => {
      await createComponent({ email: EMAIL }, invite(), said({ recoverySteps: true }));
      submit();
      await settle();
      expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).not.toBeNull();

      await pickStrict();
      expect(organizationInviteService.clearOrganizationInvite).not.toHaveBeenCalled();
    });

    it.each([
      [
        "its owners and admins",
        said({ resetBy: "ownersAndAdmins" }),
        "If you forget your master password, Harbor Dental's owners and admins can reset it, once you've been let in.",
      ],
      [
        "another owner, for a second owner",
        said({ resetBy: "owners" }),
        "If you forget your master password, another owner of Harbor Dental can reset it, once you've been let in.",
      ],
      [
        "nobody, and where to make a recovery code",
        said(),
        "If you forget your master password, nobody can reset it for you, Harbor Dental included. Once you're signed in, make a recovery code in Settings, Security, Getting back in.",
      ],
      [
        "nobody at all, where Strict is kept on",
        said({ strict: true }),
        "Harbor Dental keeps Strict on for its members: if you forget your master password, nobody can get you back in, and your vault is gone.",
      ],
    ])("tells a business's new member who could reset it: %s", async (_, about, line) => {
      await createComponent({ email: EMAIL }, invite(), about);
      expect(textOf(forgotten())).toBe(line);
      // The guide above says only that PassBundle can't, where the organization could.
      expect(textOf(el().querySelector('[data-testid="stub-organization-resets"]'))).toBe(
        String(about.resetBy != null),
      );

      submit();
      await settle(() => accountApiService.registerFinish.mock.calls.length === 1);
      expect("keykeeperStrict" in sent()).toBe(false);
      expect(router.navigate).toHaveBeenCalledWith(["/vault"]);
    });

    it("says an ended or canceled invitation is over before anyone picks a master password", async () => {
      await createComponent({ email: EMAIL }, operators(), ended());

      expect(fixture.componentInstance["viewState"]()).toBe(RegistrationFinishViewState.Error);
      expect(el().querySelector('[data-testid="stub-password-submit"]')).toBeNull();
      expect(organizationInviteService.clearOrganizationInvite).toHaveBeenCalled();
    });

    // On a bad connection the owner of a new business went on with no recovery
    // steps and nothing said about it.
    describe("when the server doesn't say what it is", () => {
      const noAnswer = () => el().querySelector('[data-testid="keykeeper-invitation-no-answer"]');
      const tryAgain = async () => {
        el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-try-again"]')!.click();
        await settle(
          () => fixture.componentInstance["viewState"]() !== RegistrationFinishViewState.Loading,
        );
      };
      const stepShown = () =>
        el().querySelector('[data-testid="keykeeper-forgot-password-step"]') != null;
      const FAILURES: [string, AboutAnswer][] = [
        ["no connection", new Error("Failed to fetch")],
        ["too many requests", new ErrorResponse({ message: "Too many requests" }, 429)],
        ["a server error", new ErrorResponse({ message: "" }, 502)],
        ["an answer that isn't one", null],
      ];

      it.each(FAILURES)("lets nobody choose a master password: %s", async (_, failure) => {
        await createComponent({ email: EMAIL }, operators(), failure);

        expect(textOf(noAnswer())).toBe(
          "The server didn't answer. Check your connection, then try again.",
        );
        expect(el().querySelector('[data-testid="stub-password-submit"]')).toBeNull();
        expect(lastTitles()?.pageTitle).toEqual({ key: "keykeeperYourInvitation" });
        // It's still there to try again with, here or after a reload.
        expect(organizationInviteService.clearOrganizationInvite).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();

        // Again, and the server still doesn't answer.
        await tryAgain();
        expect(noAnswer()).not.toBeNull();
        expect(el().querySelector('[data-testid="stub-password-submit"]')).toBeNull();
      });

      it.each([
        ["the operator's", operators(), saidOperators(), "keykeeperYourInvitationTo"],
        ["a family's", invite(), said({ recoverySteps: true }), "joinOrganizationName"],
      ])(
        "shows the recovery steps after Try again: %s invitation",
        async (_, kept, answer, title) => {
          await createComponent({ email: EMAIL }, kept, [new Error("offline"), answer]);
          await tryAgain();

          expect(noAnswer()).toBeNull();
          expect(lastTitles()?.pageTitle?.key).toBe(title);
          expect(nameInput()).not.toBeNull();
          submit();
          await settle();
          expect(stepShown()).toBe(true);
          expect(accountApiService.registerFinish).not.toHaveBeenCalled();
        },
      );

      it("says who could reset it after Try again: a business's invitation, with its policies", async () => {
        const policies = { minLength: 14 } as MasterPasswordPolicyOptions;
        await createComponent({ email: EMAIL }, invite(), [
          new Error("offline"),
          said({ resetBy: "ownersAndAdmins" }),
        ]);
        organizationInviteService.getMasterPasswordPolicyOptionsForInvite.mockResolvedValue(
          policies,
        );
        await tryAgain();

        expect(textOf(forgotten())).toBe(
          "If you forget your master password, Harbor Dental's owners and admins can reset it, once you've been let in.",
        );
        expect(fixture.componentInstance.masterPasswordPolicyOptions).toBe(policies);
        submit();
        await settle(() => accountApiService.registerFinish.mock.calls.length === 1);
        expect(stepShown()).toBe(false);
      });

      it("goes on as a sign-up of their own after Try again, if the invitation is gone", async () => {
        await createComponent({ email: EMAIL }, operators(), new Error("offline"));
        expect(noAnswer()).not.toBeNull();
        // Signed out in another tab, which forgets it.
        organizationInviteService.getOrganizationInvite.mockResolvedValue(null);
        await tryAgain();

        expect(noAnswer()).toBeNull();
        expect(lastTitles()?.pageTitle).toEqual({ key: "setAStrongPassword" });
        submit();
        await settle();
        expect(stepShown()).toBe(true);
      });

      it("says it ended after Try again, if it did", async () => {
        await createComponent({ email: EMAIL }, operators(), [new Error("offline"), ended()]);
        await tryAgain();

        expect(fixture.componentInstance["viewState"]()).toBe(RegistrationFinishViewState.Error);
        expect(organizationInviteService.clearOrganizationInvite).toHaveBeenCalled();
      });
    });

    it("sends someone whose account is there already to sign in", async () => {
      await createComponent({ email: EMAIL }, operators(), saidOperators({ hasAccount: true }));
      expect(router.navigate).toHaveBeenCalledWith(["/login"], { queryParams: { email: EMAIL } });
      expect(organizationInviteService.clearOrganizationInvite).toHaveBeenCalled();
    });

    it("keeps an organization's invitation for signing in to finish joining, where the account is there already", async () => {
      await createComponent({ email: EMAIL }, invite(), said({ hasAccount: true }));
      expect(router.navigate).toHaveBeenCalledWith(["/login"], { queryParams: { email: EMAIL } });
      expect(organizationInviteService.clearOrganizationInvite).not.toHaveBeenCalled();
    });

    it("asks for a name, and sends it", async () => {
      await createComponent({ email: EMAIL }, invite(), said());
      nameInput()!.value = "  Ana Reyes ";
      nameInput()!.dispatchEvent(new Event("input"));
      submit();
      await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

      expect(sent().keykeeperName).toBe("Ana Reyes");
    });

    it("sends no name when it's left empty", async () => {
      await createComponent({ email: EMAIL }, invite(), said());
      submit();
      await settle(() => accountApiService.registerFinish.mock.calls.length === 1);

      expect("keykeeperName" in sent()).toBe(false);
    });

    it("doesn't ask for a name twice: the sign-up form asked for it", async () => {
      await createComponent();
      expect(nameInput()).toBeNull();
    });

    it("forgets an invitation someone else opened here", async () => {
      await createComponent(
        { email: EMAIL, token: TOKEN },
        invite({ email: "ben@example.test" }),
        said({ email: "ben@example.test" }),
      );
      expect(organizationInviteService.clearOrganizationInvite).toHaveBeenCalled();

      submit();
      await settle();
      // So this is a personal sign-up.
      expect(el().querySelector('[data-testid="keykeeper-forgot-password-step"]')).not.toBeNull();
    });
  });
});
