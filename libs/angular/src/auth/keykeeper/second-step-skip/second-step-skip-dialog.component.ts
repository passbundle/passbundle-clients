// Keykeeper: asks once before skipping "Add a second step" at personal sign-up,
// in the web vault and the browser extension alike, with sentences that match
// the server's email and new-device check settings and whether Strict was
// chosen (DESIGN.md, "Two-step login at sign-up (D47.2)").

import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  ButtonModule,
  DIALOG_DATA,
  DialogModule,
  DialogRef,
  DialogService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export type KeykeeperSecondStepSkipDialogData = {
  body: string;
};

export const KeykeeperSecondStepSkipChoice = Object.freeze({
  SetItUp: "set-up",
  SkipForNow: "skip",
} as const);
export type KeykeeperSecondStepSkipChoice =
  (typeof KeykeeperSecondStepSkipChoice)[keyof typeof KeykeeperSecondStepSkipChoice];

@Component({
  selector: "app-keykeeper-second-step-skip-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, DialogModule, I18nPipe, TypographyModule],
  template: `
    <bit-dialog
      dialogSize="small"
      [title]="'keykeeperSecondStepSkipTitle' | i18n"
      data-testid="keykeeper-second-step-skip-dialog"
    >
      <ng-container bitDialogContent>
        <p bitTypography="body1" class="tw-mb-0" data-testid="keykeeper-second-step-skip-body">
          {{ data.body }}
        </p>
      </ng-container>
      <ng-container bitDialogFooter>
        <button
          id="keykeeper-second-step-skip_button_set-up"
          data-testid="keykeeper-second-step-skip-set-up"
          bitButton
          type="button"
          buttonType="primary"
          (click)="chooseSetItUp()"
        >
          {{ "keykeeperSecondStepSkipSetItUp" | i18n }}
        </button>
        <button
          id="keykeeper-second-step-skip_button_skip-for-now"
          data-testid="keykeeper-second-step-skip-confirm"
          bitButton
          type="button"
          buttonType="secondary"
          (click)="chooseSkipForNow()"
        >
          {{ "keykeeperSecondStepSkipForNow" | i18n }}
        </button>
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperSecondStepSkipDialogComponent {
  protected readonly data = inject<KeykeeperSecondStepSkipDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<KeykeeperSecondStepSkipChoice>>(DialogRef);

  /**
   * Opens the confirm dialog and resolves to `true` only when the person picks
   * "Skip for now"; "Set it up", Escape, or closing the dialog returns `false`.
   */
  static async confirmSkip(dialogService: DialogService, body: string): Promise<boolean> {
    const ref = dialogService.open<
      KeykeeperSecondStepSkipChoice | string | undefined,
      KeykeeperSecondStepSkipDialogData
    >(KeykeeperSecondStepSkipDialogComponent, {
      data: { body },
    });
    const result = await firstValueFrom(ref.closed);
    return result === KeykeeperSecondStepSkipChoice.SkipForNow;
  }

  protected chooseSetItUp(): void {
    void this.dialogRef.close(KeykeeperSecondStepSkipChoice.SetItUp);
  }

  protected chooseSkipForNow(): void {
    void this.dialogRef.close(KeykeeperSecondStepSkipChoice.SkipForNow);
  }
}
