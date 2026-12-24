import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock, MockProxy } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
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
import { RecoveryCodeCheckError } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  DEFAULT_KDF_CONFIG,
  EncString,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { PasswordInputResult } from "../../input-password/password-input-result";
import { KeykeeperRegistrationFinishOptions } from "../registration-finish/registration-finish.service";

import { KeykeeperRecoveryStepsComponent } from "./keykeeper-recovery-steps.component";
import {
  formatRecoverySheetDate,
  KeykeeperRecoveryStepsService,
  RECOVERY_CODE_CLIPBOARD_CLEAR_MS,
} from "./keykeeper-recovery-steps.service";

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

describe("KeykeeperRecoveryStepsComponent and KeykeeperRecoveryCodeStepComponent", () => {
  let fixture: ComponentFixture<KeykeeperRecoveryStepsComponent>;
  let apiService: MockProxy<ApiService>;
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
  const isDisabled = (btn: HTMLButtonElement) =>
    btn.disabled || btn.getAttribute("aria-disabled") === "true";
  const textOf = (node: Element | null) => node?.textContent?.replace(/\s+/g, " ").trim() ?? "";

  async function settle() {
    for (let i = 0; i < 50; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      if (el().querySelector('[data-testid="keykeeper-recovery-code-loading"]') == null && i > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    fixture.detectChanges();
  }

  async function render(sendsEmail = true) {
    apiService = mock<ApiService>();
    apiService.send.mockResolvedValue({ keykeeper: { sendsEmail } });
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    const masterKey = new SymmetricCryptoKey(new Uint8Array(32).fill(5)) as MasterKey;
    const userKeyBytes = new Uint8Array(64);
    for (let i = 0; i < 64; i++) {
      userKeyBytes[i] = (i * 3 + 11) & 0xff;
    }
    const userKey = new SymmetricCryptoKey(userKeyBytes) as UserKey;
    legacyCompatKeyService.makeMasterKey.mockResolvedValue(masterKey);
    legacyCompatKeyService.makeUserKey.mockResolvedValue([
      userKey,
      new EncString("2.encIv==|encData==|encMac=="),
    ]);
    platformUtilsService = mock<PlatformUtilsService>();
    toastService = mock<ToastService>();

    await TestBed.configureTestingModule({
      imports: [KeykeeperRecoveryStepsComponent],
      providers: [
        KeykeeperRecoveryStepsService,
        { provide: ApiService, useValue: apiService },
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
    fixture = TestBed.createComponent(KeykeeperRecoveryStepsComponent);
    fixture.componentRef.setInput("email", EMAIL);
    fixture.componentRef.setInput("passwordInputResult", passwordInputResult);
    await settle();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    TestBed.resetTestingModule();
  });

  async function goToRecoveryCodeSheet() {
    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-keep"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    await settle();
  }

  it("shows the 12 words in two numbered columns, email, address, date, and lines, with Continue disabled until saved is ticked", async () => {
    await render(true);
    expect(apiService.send).toHaveBeenCalledTimes(1);

    await goToRecoveryCodeSheet();

    const prepared = recoveryStepsService.getPreparedCode()!;
    expect(prepared).not.toBeNull();
    expect(textOf(el().querySelector("h1"))).toBe("PassBundle recovery code");

    const col1 = [...el().querySelectorAll('[data-testid="keykeeper-recovery-code-col-1"] li')].map(
      textOf,
    );
    const col2 = [...el().querySelectorAll('[data-testid="keykeeper-recovery-code-col-2"] li')].map(
      textOf,
    );
    expect(col1).toEqual(prepared.words.slice(0, 6).map((w, i) => `${i + 1}.${w}`));
    expect(col2).toEqual(prepared.words.slice(6, 12).map((w, i) => `${i + 7}.${w}`));

    expect(textOf(el().querySelector('[data-testid="keykeeper-recovery-code-email"]'))).toBe(EMAIL);
    expect(textOf(el().querySelector('[data-testid="keykeeper-recovery-code-server"]'))).toBe(
      SERVER,
    );
    expect(textOf(el().querySelector('[data-testid="keykeeper-recovery-code-date"]'))).toBe(
      formatRecoverySheetDate(prepared.madeAt),
    );
    expect(textOf(el().querySelector('[data-testid="keykeeper-recovery-code-sheet-lines"]'))).toBe(
      "With your email, this sheet can open your vault. Your devices are told when it's used, and can cancel it until your recovery code wait ends (3 days unless you change it). Keep it somewhere safe, like with your passport, not on this device. A new sheet replaces this one.",
    );

    const continueBtn = el().querySelector<HTMLButtonElement>(
      '[data-testid="keykeeper-recovery-code-continue"]',
    )!;
    expect(isDisabled(continueBtn)).toBe(true);

    const savedBox = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-saved"]',
    )!;
    savedBox.click();
    fixture.detectChanges();
    expect(isDisabled(continueBtn)).toBe(false);
  });

  it("uses the no-email first sentence on the sheet when the server sends no email", async () => {
    await render(false);
    await goToRecoveryCodeSheet();

    expect(
      textOf(el().querySelector('[data-testid="keykeeper-recovery-code-sheet-lines"]')),
    ).toContain("This sheet can open your vault. Your devices are told when it's used");
    expect(
      textOf(el().querySelector('[data-testid="keykeeper-recovery-code-sheet-lines"]')),
    ).not.toContain("With your email");
  });

  it("shows an error with Try again when makeRecoveryCode throws, and sends nothing", async () => {
    await render(true);
    let completed: KeykeeperRegistrationFinishOptions | null = null;
    fixture.componentInstance.complete.subscribe((value) => (completed = value));

    const spy = jest
      .spyOn(recoveryStepsService, "prepareRecoveryCode")
      .mockRejectedValueOnce(new RecoveryCodeCheckError("check failed"));

    await goToRecoveryCodeSheet();

    expect(textOf(el().querySelector('[data-testid="keykeeper-recovery-code-make-error"]'))).toBe(
      "PassBundle couldn't make your recovery code. Try again.",
    );
    expect(completed).toBeNull();

    spy.mockRestore();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-try-again"]')!
      .click();
    await settle();

    expect(el().querySelector('[data-testid="keykeeper-recovery-code-sheet"]')).not.toBeNull();
  });

  it("asks for two random positions, shows the sheet again and picks new positions on a wrong word, and completes when both match", async () => {
    await render(true);
    let completed: KeykeeperRegistrationFinishOptions | null = null;
    fixture.componentInstance.complete.subscribe((value) => (completed = value));

    await goToRecoveryCodeSheet();
    const prepared = recoveryStepsService.getPreparedCode()!;

    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-recovery-code-saved"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
      .click();
    fixture.detectChanges();

    const firstPrompt = textOf(
      el().querySelector('[data-testid="keykeeper-recovery-code-check-prompt"]'),
    );
    const firstMatch = /^Type word (\d+) and word (\d+) from your sheet$/.exec(firstPrompt)!;
    expect(firstMatch).not.toBeNull();
    const firstPair: [number, number] = [Number(firstMatch[1]), Number(firstMatch[2])];
    expect(firstPair[0]).toBeLessThan(firstPair[1]);

    // Type a wrong word: returns to the sheet with the message.
    const firstInput = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-first-word"]',
    )!;
    const secondInput = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-second-word"]',
    )!;
    firstInput.value = "not-that-word";
    firstInput.dispatchEvent(new Event("input"));
    secondInput.value = prepared.words[firstPair[1] - 1];
    secondInput.dispatchEvent(new Event("input"));
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    fixture.detectChanges();

    expect(completed).toBeNull();
    expect(el().querySelector('[data-testid="keykeeper-recovery-code-sheet"]')).not.toBeNull();
    expect(el().querySelector('[data-testid="keykeeper-recovery-code-save-pdf"]')).not.toBeNull();
    expect(textOf(el().querySelector('[data-testid="keykeeper-recovery-code-wrong-word"]'))).toBe(
      "One of those words wasn't right. Check your sheet and try again.",
    );

    // Continue again: asks for two new positions.
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
      .click();
    fixture.detectChanges();

    const secondPrompt = textOf(
      el().querySelector('[data-testid="keykeeper-recovery-code-check-prompt"]'),
    );
    const secondMatch = /^Type word (\d+) and word (\d+) from your sheet$/.exec(secondPrompt)!;
    const secondPair: [number, number] = [Number(secondMatch[1]), Number(secondMatch[2])];
    expect(secondPair).not.toEqual(firstPair);

    // Type both right words with uppercase and extra whitespace.
    const retryFirst = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-first-word"]',
    )!;
    const retrySecond = el().querySelector<HTMLInputElement>(
      '[data-testid="keykeeper-recovery-code-second-word"]',
    )!;
    retryFirst.value = `  ${prepared.words[secondPair[0] - 1].toUpperCase()} `;
    retryFirst.dispatchEvent(new Event("input"));
    retrySecond.value = prepared.words[secondPair[1] - 1];
    retrySecond.dispatchEvent(new Event("input"));
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    fixture.detectChanges();

    expect(completed).toEqual({
      recoveryCode: {
        userKey: prepared.userKey,
        encryptedUserKey: prepared.encryptedUserKey,
        proofHash: prepared.proofHash,
        wrap: prepared.wrap,
      },
    });
  });

  it("clears the copied recovery code after 60 seconds", async () => {
    await render(true);
    await goToRecoveryCodeSheet();
    const code = recoveryStepsService.getPreparedCode()!.code;
    platformUtilsService.readFromClipboard.mockResolvedValue(code);

    jest.useFakeTimers();
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-copy"]')!.click();

    expect(platformUtilsService.copyToClipboard).toHaveBeenCalledWith(
      code,
      expect.objectContaining({ clearMs: RECOVERY_CODE_CLIPBOARD_CLEAR_MS }),
    );
    jest.advanceTimersByTime(RECOVERY_CODE_CLIPBOARD_CLEAR_MS);
    await Promise.resolve();
    await Promise.resolve();
    expect(platformUtilsService.copyToClipboard).toHaveBeenLastCalledWith(
      "",
      expect.objectContaining({ clearing: true }),
    );
  });

  it("throws away a shown recovery code and its user key when going back and picking Strict", async () => {
    await render(true);
    let completed: KeykeeperRegistrationFinishOptions | null = null;
    fixture.componentInstance.complete.subscribe((value) => (completed = value));

    await goToRecoveryCodeSheet();
    expect(recoveryStepsService.getPreparedCode()).not.toBeNull();

    // Go back to step A and pick Strict.
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-back"]')!.click();
    fixture.detectChanges();
    expect(apiService.send).toHaveBeenCalledTimes(1);

    el().querySelector<HTMLElement>('[data-testid="keykeeper-choice-strict"]')!.click();
    fixture.detectChanges();

    expect(recoveryStepsService.getPreparedCode()).toBeNull();

    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-strict-ack"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-forgot-password-continue"]')!
      .click();
    fixture.detectChanges();

    expect(completed).toEqual({ strict: true });
  });
});
