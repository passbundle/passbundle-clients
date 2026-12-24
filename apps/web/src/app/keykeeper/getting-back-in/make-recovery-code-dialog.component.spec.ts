import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { KeykeeperRecoveryStepsService } from "@bitwarden/auth/angular";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserKey } from "@bitwarden/common/types/key";
import { DIALOG_DATA, DialogRef, ToastService } from "@bitwarden/components";
import { openRecoveryWrap, recoveryCodeSecrets } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { LegacyCompatKeyService, SymmetricCryptoKey } from "@bitwarden/legacy-crypto";

import * as brandMessages from "../../../../../../brand/messages.en.json";
import { useNodeWebCrypto } from "../webcrypto.spec-util";

import {
  KeykeeperMakeRecoveryCodeDialogComponent,
  KeykeeperMakeRecoveryCodeDialogData,
  KeykeeperMakeRecoveryCodeDialogResult,
} from "./make-recovery-code-dialog.component";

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

describe("KeykeeperMakeRecoveryCodeDialogComponent", () => {
  let fixture: ComponentFixture<KeykeeperMakeRecoveryCodeDialogComponent>;
  let dialogRef: ReturnType<
    typeof mock<DialogRef<KeykeeperMakeRecoveryCodeDialogResult | undefined>>
  >;
  let legacyCompatKeyService: ReturnType<typeof mock<LegacyCompatKeyService>>;

  const userKeyBytes = new Uint8Array(64).fill(9);
  const currentUserKey = () => new SymmetricCryptoKey(userKeyBytes) as UserKey;
  const el = () => fixture.nativeElement as HTMLElement;

  async function render(replacing: boolean) {
    dialogRef = mock<DialogRef<KeykeeperMakeRecoveryCodeDialogResult | undefined>>();
    legacyCompatKeyService = mock<LegacyCompatKeyService>();
    const data: KeykeeperMakeRecoveryCodeDialogData = {
      email: "ana@example.test",
      userKey: currentUserKey(),
      sendsEmail: true,
      replacing,
    };

    await TestBed.configureTestingModule({
      imports: [KeykeeperMakeRecoveryCodeDialogComponent],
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

    fixture = TestBed.createComponent(KeykeeperMakeRecoveryCodeDialogComponent);
    for (let i = 0; i < 50; i++) {
      fixture.detectChanges();
      if (el().querySelector('[data-testid="keykeeper-recovery-code-loading"]') == null && i > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    fixture.detectChanges();
  }

  async function completeWordCheck() {
    const words = Array.from(
      el().querySelectorAll('[data-testid="keykeeper-recovery-code-word"]'),
      (li) => li.textContent!.replace(/^\s*\d+\.\s*/, "").trim(),
    );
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
    fill("keykeeper-recovery-code-first-word", words[first - 1]);
    fill("keykeeper-recovery-code-second-word", words[second - 1]);
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-check-continue"]')!
      .click();
    fixture.detectChanges();
    return words.join(" ");
  }

  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it("wraps the current user key without making a new one, shows the old-code notice, and keeps the key-change offer unticked by default", async () => {
    await render(true);

    expect(legacyCompatKeyService.makeMasterKey).not.toHaveBeenCalled();
    expect(legacyCompatKeyService.makeUserKey).not.toHaveBeenCalled();
    expect(
      el()
        .querySelector('[data-testid="getting-back-in-old-code-stops-working"]')
        ?.textContent?.trim(),
    ).toBe("The old one stops working once the new one is saved.");

    const offer = el().querySelector('[data-testid="getting-back-in-key-change-offer"]');
    expect(offer?.textContent).toContain(
      "Your old sheet still opens your vault's current key from any copy of our data made before today. If someone may have seen it, change your encryption key too.",
    );
    const checkbox = el().querySelector<HTMLInputElement>(
      '[data-testid="getting-back-in-rotate-key"]',
    )!;
    expect(checkbox.checked).toBe(false);
    // The offer comes before the sheet.
    expect(el().querySelector('[data-testid="keykeeper-recovery-code-word"]')).toBeNull();
    el()
      .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-make-code-go-on"]')!
      .click();
    // The sheet makes its code once it's shown.
    for (let i = 0; i < 50; i++) {
      fixture.detectChanges();
      if (el().querySelector('[data-testid="keykeeper-recovery-code-saved"]') != null) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const canonical = await completeWordCheck();

    expect(dialogRef.close).toHaveBeenCalledTimes(1);
    const closedWith = dialogRef.close.mock.calls[0][0]!;
    expect(closedWith.rotateKey).toBe(false);
    const secrets = await recoveryCodeSecrets(canonical);
    const opened = await openRecoveryWrap(closedWith.code.wrap, secrets.wrapKey);
    expect("userKey" in opened && opened.userKey).toEqual(userKeyBytes);
  });

  it("with 'Change my encryption key too' ticked, makes no sheet here: the key change makes the new one", async () => {
    await render(true);

    const checkbox = el().querySelector<HTMLInputElement>(
      '[data-testid="getting-back-in-rotate-key"]',
    )!;
    checkbox.click();
    fixture.detectChanges();
    expect(checkbox.checked).toBe(true);
    el()
      .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-make-code-go-on"]')!
      .click();

    expect(dialogRef.close).toHaveBeenCalledWith({ code: null, rotateKey: true });
    expect(el().querySelector('[data-testid="keykeeper-recovery-code-word"]')).toBeNull();
  });

  it("omits the old-sheet lines when making a recovery code from none, and closes without saving on Back", async () => {
    await render(false);

    expect(el().querySelector('[data-testid="getting-back-in-old-code-stops-working"]')).toBeNull();
    expect(el().querySelector('[data-testid="getting-back-in-key-change-offer"]')).toBeNull();

    el().querySelector<HTMLButtonElement>('[data-testid="keykeeper-recovery-code-back"]')!.click();
    expect(dialogRef.close).toHaveBeenCalledWith(undefined);
  });
});
