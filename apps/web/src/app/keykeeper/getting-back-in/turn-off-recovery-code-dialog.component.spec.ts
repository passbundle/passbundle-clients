import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DialogRef } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  KeykeeperTurnOffRecoveryCodeDialogComponent,
  KeykeeperTurnOffRecoveryCodeDialogResult,
} from "./turn-off-recovery-code-dialog.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

describe("KeykeeperTurnOffRecoveryCodeDialogComponent", () => {
  let fixture: ComponentFixture<KeykeeperTurnOffRecoveryCodeDialogComponent>;
  let dialogRef: ReturnType<
    typeof mock<DialogRef<KeykeeperTurnOffRecoveryCodeDialogResult | undefined>>
  >;

  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    dialogRef = mock<DialogRef<KeykeeperTurnOffRecoveryCodeDialogResult | undefined>>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperTurnOffRecoveryCodeDialogComponent],
      providers: [
        { provide: DialogRef, useValue: dialogRef },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-US" } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperTurnOffRecoveryCodeDialogComponent);
    fixture.detectChanges();
  });

  it("shows the sentence without helpers and offers key rotation unticked by default", () => {
    const body = el()
      .querySelector('[data-testid="getting-back-in-turn-off-code-body"]')
      ?.textContent?.trim();
    expect(body).toBe(
      "Without a recovery code, a forgotten master password can only be recovered from a device that still unlocks, or not at all.",
    );
    expect(body).not.toMatch(/helper/i);

    const checkbox = el().querySelector<HTMLInputElement>(
      '[data-testid="getting-back-in-rotate-key"]',
    )!;
    expect(checkbox.checked).toBe(false);

    el()
      .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-turn-off-code-confirm"]')!
      .click();
    expect(dialogRef.close).toHaveBeenCalledWith({ confirmed: true, rotateKey: false });
  });

  it("passes rotateKey: true when ticked, and undefined when canceled", () => {
    const checkbox = el().querySelector<HTMLInputElement>(
      '[data-testid="getting-back-in-rotate-key"]',
    )!;
    checkbox.click();
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-turn-off-code-confirm"]')!
      .click();
    expect(dialogRef.close).toHaveBeenCalledWith({ confirmed: true, rotateKey: true });

    el()
      .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-turn-off-code-cancel"]')!
      .click();
    expect(dialogRef.close).toHaveBeenLastCalledWith(undefined);
  });
});
