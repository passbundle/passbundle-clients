import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { BehaviorSubject, Subject } from "rxjs";

import { KeykeeperRecoveryStepsService } from "@bitwarden/auth/angular";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserKey } from "@bitwarden/common/types/key";
import { DIALOG_DATA, DialogRef, DialogService, ToastService } from "@bitwarden/components";
import { openRecoveryWrap, recoveryCodeSecrets } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { LegacyCompatKeyService, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { useNodeWebCrypto } from "../webcrypto.spec-util";

import {
  KeykeeperKeyChangeCodeDialogComponent,
  KeykeeperKeyChangeCodeDialogData,
} from "./key-change-code-dialog.component";

useNodeWebCrypto();

type BrandEntry = { message: string; placeholders?: Record<string, { content: string }> };
const MESSAGES = brandMessages as unknown as Record<string, BrandEntry>;

function translate(key: string, ...args: string[]): string {
  const entry = MESSAGES[key];
  if (!entry) {
    return key;
  }
  let text = entry.message;
  for (const [name, placeholder] of Object.entries(entry.placeholders ?? {})) {
    const index = Number(placeholder.content.replace("$", "")) - 1;
    text = text.replace(new RegExp(`\\$${name.toUpperCase()}\\$`, "g"), args[index] ?? "");
  }
  return text;
}

describe("KeykeeperKeyChangeCodeDialogComponent", () => {
  let fixture: ComponentFixture<KeykeeperKeyChangeCodeDialogComponent>;
  let dialogRef: { close: jest.Mock };
  let legacyCompatKeyService: ReturnType<typeof mock<LegacyCompatKeyService>>;

  // The key change's new user key: the code must wrap this one, not the account's current key.
  const newUserKeyBytes = new Uint8Array(64).fill(23);
  const newUserKey = () => new SymmetricCryptoKey(newUserKeyBytes) as UserKey;
  const el = () => fixture.nativeElement as HTMLElement;

  async function render() {
    dialogRef = { close: jest.fn() };
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    const data: KeykeeperKeyChangeCodeDialogData = {
      email: "ana@example.test",
      userKey: newUserKey(),
      sendsEmail: true,
    };

    await TestBed.configureTestingModule({
      imports: [KeykeeperKeyChangeCodeDialogComponent],
      providers: [
        KeykeeperRecoveryStepsService,
        { provide: DIALOG_DATA, useValue: data },
        { provide: DialogRef, useValue: dialogRef },
        { provide: LegacyCompatKeyService, useValue: legacyCompatKeyService },
        { provide: PlatformUtilsService, useValue: mock<PlatformUtilsService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-US" } },
        {
          provide: EnvironmentService,
          useValue: {
            environment$: new BehaviorSubject({
              getWebVaultUrl: () => "https://vault.example.test",
            } as unknown as Environment),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperKeyChangeCodeDialogComponent);
    for (let i = 0; i < 50; i++) {
      fixture.detectChanges();
      if (el().querySelector('[data-testid="keykeeper-recovery-code-loading"]') == null && i > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    fixture.detectChanges();
  }

  function words(): string[] {
    return Array.from(el().querySelectorAll('[data-testid="keykeeper-recovery-code-word"]'), (li) =>
      li.textContent!.replace(/^\s*\d+\.\s*/, "").trim(),
    );
  }

  /** Ticks "I saved it", continues, and types the two words asked for (right ones unless told). */
  function checkWords(sheet: string[], wrong = false) {
    el().querySelector<HTMLInputElement>('[data-testid="keykeeper-recovery-code-saved"]')!.click();
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-continue"]')!
      .click();
    fixture.detectChanges();

    const prompt = el().querySelector(
      '[data-testid="keykeeper-recovery-code-check-prompt"]',
    )!.textContent!;
    const [first, second] = (prompt.match(/\d+/g) ?? []).map(Number);
    const fill = (testId: string, value: string) => {
      const input = el().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event("input"));
    };
    fill("keykeeper-recovery-code-first-word", wrong ? "nothing" : sheet[first - 1]);
    fill("keykeeper-recovery-code-second-word", sheet[second - 1]);
    fixture.detectChanges();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    fixture.detectChanges();
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("says the old sheet stops working, and closes with a code that wraps the new user key once two words check out", async () => {
    await render();

    expect(el().querySelector('[data-testid="key-change-code-line"]')?.textContent?.trim()).toBe(
      "Changing your encryption key replaces your recovery code. Save the new one: your old sheet stops working once this is saved.",
    );
    // The sheet wraps the key it's given: no new user key, no master key.
    expect(legacyCompatKeyService.makeUserKey).not.toHaveBeenCalled();
    expect(legacyCompatKeyService.makeMasterKey).not.toHaveBeenCalled();

    const sheet = words();
    expect(sheet).toHaveLength(12);
    checkWords(sheet);

    expect(dialogRef.close).toHaveBeenCalledTimes(1);
    const code = dialogRef.close.mock.calls[0][0];
    expect(code.userKey.toEncoded()).toEqual(newUserKeyBytes);
    const secrets = await recoveryCodeSecrets(sheet.join(" "));
    const opened = await openRecoveryWrap(code.wrap, secrets.wrapKey);
    expect("userKey" in opened && opened.userKey).toEqual(newUserKeyBytes);
    expect(code.proofHash).toEqual(expect.any(String));
  });

  it("doesn't close while a word is wrong", async () => {
    await render();
    checkWords(words(), true);
    expect(dialogRef.close).not.toHaveBeenCalled();
    expect(el().querySelector('[data-testid="keykeeper-recovery-code-wrong-word"]')).not.toBeNull();
  });

  it("closes with nothing on Back", async () => {
    await render();
    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-back"]')!.click();
    expect(dialogRef.close).toHaveBeenCalledWith(undefined);
  });

  it("open() gives the checked code, and null when the sheet was closed", async () => {
    const made = { userKey: newUserKey(), proofHash: "hash", wrap: "2.a|b|c" };
    const closed = new Subject<unknown>();
    const dialogService = { open: jest.fn(() => ({ closed })) } as unknown as DialogService;

    const opening = KeykeeperKeyChangeCodeDialogComponent.open(dialogService, {
      email: "ana@example.test",
      userKey: newUserKey(),
      sendsEmail: false,
    });
    closed.next(made);
    await expect(opening).resolves.toBe(made);
    expect((dialogService.open as jest.Mock).mock.calls[0][1]).toEqual({
      data: { email: "ana@example.test", userKey: expect.anything(), sendsEmail: false },
    });

    const closing = KeykeeperKeyChangeCodeDialogComponent.open(dialogService, {
      email: "ana@example.test",
      userKey: newUserKey(),
      sendsEmail: true,
    });
    closed.next(undefined);
    await expect(closing).resolves.toBeNull();
  });
});
