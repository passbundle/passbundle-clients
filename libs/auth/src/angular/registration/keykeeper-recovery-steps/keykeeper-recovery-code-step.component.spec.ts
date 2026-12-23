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
import { openRecoveryWrap, recoveryCodeSecrets } from "@bitwarden/key-management";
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

  async function render(sendsEmail = true, userKey: UserKey | null = null) {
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
    if (userKey != null) {
      fixture.componentRef.setInput("userKey", userKey);
    } else {
      fixture.componentRef.setInput("passwordInputResult", passwordInputResult);
    }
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

  // Keykeeper: the end of a recovery (DESIGN.md, "The recovery code (D47.1)",
  // "Using it", step 8): the same sheet and check, for the user key it opened.
  describe("for a user key a recovery opened", () => {
    const openedKeyBytes = new Uint8Array(64).fill(5);
    const openedKey = () => new SymmetricCryptoKey(openedKeyBytes) as UserKey;

    /** The word the sheet shows at a 1-based position. */
    const sheetWord = (position: number) =>
      Array.from(el().querySelectorAll('[data-testid="keykeeper-recovery-code-word"]'))
        [position - 1].textContent!.replace(/^\s*\d+\.\s*/, "")
        .trim();

    async function checkWords(right: boolean) {
      const words = Array.from(
        el().querySelectorAll('[data-testid="keykeeper-recovery-code-word"]'),
        (li) => li.textContent!.replace(/^\s*\d+\.\s*/, "").trim(),
      );
      el()
        .querySelector<HTMLInputElement>('[data-testid="keykeeper-recovery-code-saved"]')!
        .click();
      fixture.detectChanges();
      el()
        .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
        .click();
      fixture.detectChanges();
      const prompt = el().querySelector(
        '[data-testid="keykeeper-recovery-code-check-prompt"]',
      )!.textContent!;
      const [first, second] = (prompt.match(/\d+/g) ?? []).map(Number);
      const type = (testId: string, value: string) => {
        const input = el().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
        input.value = value;
        input.dispatchEvent(new Event("input"));
      };
      type("keykeeper-recovery-code-first-word", right ? words[first - 1] : "wrong");
      type("keykeeper-recovery-code-second-word", words[second - 1]);
      fixture.detectChanges();
      el()
        .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
        .click();
      fixture.detectChanges();
    }

    it("shows a sheet whose code wraps that key, and makes no new one", async () => {
      await render(true, openedKey());

      expect(legacyCompatKeyService.makeMasterKey).not.toHaveBeenCalled();
      expect(legacyCompatKeyService.makeUserKey).not.toHaveBeenCalled();
      expect(el().querySelectorAll('[data-testid="keykeeper-recovery-code-word"]')).toHaveLength(
        12,
      );
      const code = Array.from({ length: 12 }, (_, i) => sheetWord(i + 1)).join(" ");
      const made = await new Promise<{ wrap: string }>((resolve) => {
        fixture.componentInstance.verifiedNewCode.subscribe(resolve);
        void checkWords(true);
      });
      const secrets = await recoveryCodeSecrets(code);
      const opened = await openRecoveryWrap(made.wrap, secrets.wrapKey);
      expect("userKey" in opened && opened.userKey).toEqual(openedKeyBytes);
    });

    it("gives the checked code for that key on its own output, not sign-up's", async () => {
      await render(true, openedKey());
      const forKey: unknown[] = [];
      const forSignUp: unknown[] = [];
      fixture.componentInstance.verifiedNewCode.subscribe((made) => forKey.push(made));
      fixture.componentInstance.verified.subscribe((made) => forSignUp.push(made));

      await checkWords(true);

      expect(forSignUp).toHaveLength(0);
      expect(forKey).toHaveLength(1);
      expect(forKey[0]).toEqual({
        userKey: expect.anything(),
        proofHash: expect.any(String),
        wrap: expect.any(String),
      });
      expect((forKey[0] as { userKey: UserKey }).userKey.toEncoded()).toEqual(openedKeyBytes);
    });

    it("says a wrong word, as at sign-up, and gives nothing", async () => {
      await render(true, openedKey());
      const forKey: unknown[] = [];
      fixture.componentInstance.verifiedNewCode.subscribe((made) => forKey.push(made));

      await checkWords(false);

      expect(forKey).toHaveLength(0);
      expect(
        el().querySelector('[data-testid="keykeeper-recovery-code-wrong-word"]'),
      ).not.toBeNull();
    });

    it("never takes over a code sign-up holds", async () => {
      const signUpWords = Array.from({ length: 12 }, () => "abacus");
      const held = jest
        .spyOn(KeykeeperRecoveryStepsService.prototype, "getPreparedCode")
        .mockReturnValue({
          userKey: new SymmetricCryptoKey(new Uint8Array(64).fill(8)) as UserKey,
          encryptedUserKey: new EncString("2.iv==|ct==|mac=="),
          words: signUpWords,
          code: signUpWords.join(" "),
          proofHash: "hash",
          wrap: "2.iv==|ct==|mac==",
          serverAddress: SERVER,
          madeAt: new Date(),
        });

      await render(true, openedKey());

      expect(held).not.toHaveBeenCalled();
      const shown = Array.from({ length: 12 }, (_, i) => sheetWord(i + 1));
      expect(shown).not.toEqual(signUpWords);
    });
  });
});
