import { ComponentFixture, TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DialogRef } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  KeykeeperTurnOnStrictDialogComponent,
  KeykeeperTurnOnStrictDialogResult,
} from "./turn-on-strict-dialog.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

describe("KeykeeperTurnOnStrictDialogComponent", () => {
  let fixture: ComponentFixture<KeykeeperTurnOnStrictDialogComponent>;
  let dialogRef: ReturnType<typeof mock<DialogRef<KeykeeperTurnOnStrictDialogResult | undefined>>>;

  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(async () => {
    dialogRef = mock<DialogRef<KeykeeperTurnOnStrictDialogResult | undefined>>();
    await TestBed.configureTestingModule({
      imports: [KeykeeperTurnOnStrictDialogComponent],
      providers: [
        { provide: DialogRef, useValue: dialogRef },
        { provide: I18nService, useValue: { t: translate, translationLocale: "en-US" } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperTurnOnStrictDialogComponent);
    fixture.detectChanges();
  });

  it("reuses sign-up's Strict warning and disables confirmation until acknowledged, with key change unticked by default", () => {
    const warning = el().querySelector('[data-testid="getting-back-in-strict-warning"]')!;
    expect(warning.textContent).toContain(
      "With Strict, forgetting your master password means losing everything in your vault.",
    );
    expect(warning.textContent).toContain(
      "No recovery code is made. Keep your master password somewhere you'll always find it.",
    );
    expect(warning.textContent).toContain("I understand nobody can get me back in");

    const confirmButton = el().querySelector<HTMLButtonElement>(
      '[data-testid="getting-back-in-strict-confirm"]',
    )!;
    expect(confirmButton.getAttribute("aria-disabled")).toBe("true");
    confirmButton.click();
    expect(dialogRef.close).not.toHaveBeenCalled();

    const rotateCheckbox = el().querySelector<HTMLInputElement>(
      '[data-testid="getting-back-in-rotate-key"]',
    )!;
    expect(rotateCheckbox.checked).toBe(false);

    el().querySelector<HTMLInputElement>('[data-testid="getting-back-in-strict-ack"]')!.click();
    fixture.detectChanges();
    expect(confirmButton.getAttribute("aria-disabled")).not.toBe("true");

    confirmButton.click();
    expect(dialogRef.close).toHaveBeenCalledWith({ confirmed: true, rotateKey: false });
  });

  it("returns rotateKey: true when ticked and undefined on Cancel", () => {
    el().querySelector<HTMLInputElement>('[data-testid="getting-back-in-strict-ack"]')!.click();
    el().querySelector<HTMLInputElement>('[data-testid="getting-back-in-rotate-key"]')!.click();
    fixture.detectChanges();

    el()
      .querySelector<HTMLButtonElement>('[data-testid="getting-back-in-strict-confirm"]')!
      .click();
    expect(dialogRef.close).toHaveBeenCalledWith({ confirmed: true, rotateKey: true });

    el().querySelector<HTMLButtonElement>('[data-testid="getting-back-in-strict-cancel"]')!.click();
    expect(dialogRef.close).toHaveBeenLastCalledWith(undefined);
  });
});
