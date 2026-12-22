import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Subject } from "rxjs";

import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { DIALOG_DATA, DialogRef, DialogService } from "@bitwarden/components";

import * as brandMessages from "../../../../../../brand/messages.en.json";

import {
  KeykeeperSecondStepSkipChoice,
  KeykeeperSecondStepSkipDialogComponent,
} from "./second-step-skip-dialog.component";

const MESSAGES = brandMessages as unknown as Record<string, { message: string }>;
const translate = (key: string) => MESSAGES[key]?.message ?? key;

describe("KeykeeperSecondStepSkipDialogComponent", () => {
  let fixture: ComponentFixture<KeykeeperSecondStepSkipDialogComponent>;
  let close: jest.Mock;

  beforeEach(async () => {
    close = jest.fn();
    await TestBed.configureTestingModule({
      imports: [KeykeeperSecondStepSkipDialogComponent],
      providers: [
        { provide: DIALOG_DATA, useValue: { body: "Skip confirmation text." } },
        { provide: DialogRef, useValue: { close } },
        { provide: I18nService, useValue: { t: translate } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(KeykeeperSecondStepSkipDialogComponent);
    fixture.detectChanges();
  });

  it("renders the text with Set it up as the main button and Skip for now as the secondary one", () => {
    const root = fixture.nativeElement as HTMLElement;
    expect(
      root.querySelector('[data-testid="keykeeper-second-step-skip-body"]')?.textContent?.trim(),
    ).toBe("Skip confirmation text.");

    const setUp = root.querySelector<HTMLButtonElement>(
      '[data-testid="keykeeper-second-step-skip-set-up"]',
    )!;
    const skipForNow = root.querySelector<HTMLButtonElement>(
      '[data-testid="keykeeper-second-step-skip-confirm"]',
    )!;
    expect(setUp.textContent?.trim()).toBe("Set it up");
    expect(skipForNow.textContent?.trim()).toBe("Skip for now");

    setUp.click();
    expect(close).toHaveBeenCalledWith(KeykeeperSecondStepSkipChoice.SetItUp);

    skipForNow.click();
    expect(close).toHaveBeenCalledWith(KeykeeperSecondStepSkipChoice.SkipForNow);
  });

  it("confirmSkip resolves true only for Skip for now, and false for Set it up or dialog dismiss", async () => {
    const closed = new Subject<KeykeeperSecondStepSkipChoice | string | undefined>();
    const dialogService = {
      open: jest.fn(() => ({ closed: closed.asObservable() })),
    } as unknown as DialogService;

    const first = KeykeeperSecondStepSkipDialogComponent.confirmSkip(dialogService, "Body");
    closed.next(KeykeeperSecondStepSkipChoice.SetItUp);
    await expect(first).resolves.toBe(false);

    const second = KeykeeperSecondStepSkipDialogComponent.confirmSkip(dialogService, "Body");
    closed.next(undefined);
    await expect(second).resolves.toBe(false);

    const third = KeykeeperSecondStepSkipDialogComponent.confirmSkip(dialogService, "Body");
    closed.next(KeykeeperSecondStepSkipChoice.SkipForNow);
    await expect(third).resolves.toBe(true);
  });
});
