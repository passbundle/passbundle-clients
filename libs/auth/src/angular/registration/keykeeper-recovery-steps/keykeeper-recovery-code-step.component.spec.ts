import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { MasterPasswordSalt } from "@bitwarden/common/key-management/master-password/types/master-password.types";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { MasterKey, UserKey } from "@bitwarden/common/types/key";
// eslint-disable-next-line no-restricted-imports
import { ToastService } from "@bitwarden/components";
// eslint-disable-next-line no-restricted-imports
import {
  DEFAULT_KDF_CONFIG,
  EncString,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { PasswordInputResult } from "../../input-password/password-input-result";

import { KeykeeperRecoveryCodeStepComponent } from "./keykeeper-recovery-code-step.component";
import { KeykeeperRecoveryStepsService } from "./keykeeper-recovery-steps.service";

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

describe("KeykeeperRecoveryCodeStepComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryCodeStepComponent>;
  let legacyCompatKeyService: MockProxy<LegacyCompatKeyService>;
  let platformUtilsService: MockProxy<PlatformUtilsService>;
  let toastService: MockProxy<ToastService>;
  let recoveryStepsService: KeykeeperRecoveryStepsService;

  const EMAIL = "ana@example.test";
  const SERVER = "https://vault.example.test";
  const passwordInputResult: PasswordInputResult = {
    newPassword: "seven owls hum softly at dawn",
    salt: EMAIL as MasterPasswordSalt,
    kdfConfig: DEFAULT_KDF_CONFIG,
    newPasswordHint: "",
  };

  const el = () => fixture.nativeElement as HTMLElement;

  async function render(sendsEmail = true) {
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    legacyCompatKeyService.makeMasterKey.mockResolvedValue(
      new SymmetricCryptoKey(new Uint8Array(32).fill(4)) as MasterKey,
    );
    legacyCompatKeyService.makeUserKey.mockResolvedValue([
      new SymmetricCryptoKey(new Uint8Array(64).fill(8)) as UserKey,
      new EncString("2.iv==|ct==|mac=="),
    ]);
    platformUtilsService = mock<PlatformUtilsService>();
    toastService = mock<ToastService>();

    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryCodeStepComponent],
      providers: [
        KeykeeperRecoveryStepsService,
        { provide: LegacyCompatKeyService, useValue: legacyCompatKeyService },
        { provide: PlatformUtilsService, useValue: platformUtilsService },
        { provide: ToastService, useValue: toastService },
        { provide: I18nService, useValue: { t: translate } },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: new BehaviorSubject({
              getWebVaultUrl: () => SERVER,
            } as unknown as Environment),
          },
        },
      ],
    }).compileComponents();

    recoveryStepsService = TestBed.inject(KeykeeperRecoveryStepsService);
    fixture = TestBed.createComponent(KeykeeperRecoveryCodeStepComponent);
    fixture.componentRef.setInput("email", EMAIL);
    fixture.componentRef.setInput("passwordInputResult", passwordInputResult);
    fixture.componentRef.setInput("sendsEmail", sendsEmail);
    for (let i = 0; i < 50; i++) {
      fixture.detectChanges();
      if (el().querySelector('[data-testid="keykeeper-recovery-code-loading"]') == null && i > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    fixture.detectChanges();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("opens the sheet print page for both Save as PDF and Print buttons", async () => {
    await render(true);
    const printSpy = jest
      .spyOn(recoveryStepsService, "printRecoverySheet")
      .mockImplementation(() => undefined);

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-save-pdf"]')!
      .click();
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-print"]')!.click();

    expect(printSpy).toHaveBeenCalledTimes(2);
    expect(printSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "PassBundle recovery code",
        email: EMAIL,
        serverAddress: SERVER,
        words: recoveryStepsService.getPreparedCode()!.words,
      }),
    );
  });

  it("emits back when Back is clicked from the sheet or the word check", async () => {
    await render(true);
    let backCount = 0;
    fixture.componentInstance.back.subscribe(() => backCount++);

    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-back"]')!.click();
    expect(backCount).toBe(1);

    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-recovery-code-saved"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
      .click();
    fixture.detectChanges();

    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-back"]')!.click();
    expect(backCount).toBe(2);
  });
});
