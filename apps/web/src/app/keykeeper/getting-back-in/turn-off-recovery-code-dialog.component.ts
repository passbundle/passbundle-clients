// Keykeeper: confirm dialog for turning off the recovery code in Settings, Security,
// "Getting back in" (DESIGN.md, "The recovery code (D47.1)", "In Settings"),
// using the design's sentence without helpers and offering a key change (unticked).

import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom } from "rxjs";

import {
  ButtonModule,
  CheckboxModule,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export type KeykeeperTurnOffRecoveryCodeDialogResult = {
  confirmed: true;
  rotateKey: boolean;
};

@Component({
  selector: "app-keykeeper-turn-off-recovery-code-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CheckboxModule,
    DialogModule,
    FormFieldModule,
    I18nPipe,
    ReactiveFormsModule,
    TypographyModule,
  ],
  template: `
    <bit-dialog
      dialogSize="default"
      [title]="'keykeeperGettingBackInTurnOffCodeTitle' | i18n"
      data-testid="getting-back-in-turn-off-code-dialog"
    >
      <ng-container bitDialogContent>
        <p bitTypography="body1" class="tw-mb-4" data-testid="getting-back-in-turn-off-code-body">
          {{ "keykeeperGettingBackInTurnOffCodeBody" | i18n }}
        </p>

        <div
          class="tw-border-t tw-border-solid tw-border-border-base tw-pt-4"
          data-testid="getting-back-in-key-change-offer"
        >
          <p bitTypography="body2" class="tw-mb-3 tw-text-fg-body">
            {{ "keykeeperGettingBackInKeyChangeOffer" | i18n }}
          </p>
          <bit-form-control disableMargin>
            <input
              id="getting-back-in-turn-off-code_checkbox_rotate-key"
              data-testid="getting-back-in-rotate-key"
              type="checkbox"
              bitCheckbox
              [formControl]="rotateKeyControl"
            />
            <bit-label>{{ "keykeeperGettingBackInKeyChangeCheckbox" | i18n }}</bit-label>
          </bit-form-control>
        </div>
      </ng-container>
      <ng-container bitDialogFooter>
        <button
          id="getting-back-in-turn-off-code_button_confirm"
          data-testid="getting-back-in-turn-off-code-confirm"
          bitButton
          type="button"
          buttonType="danger"
          (click)="confirm()"
        >
          {{ "keykeeperGettingBackInTurnOffCode" | i18n }}
        </button>
        <button
          id="getting-back-in-turn-off-code_button_cancel"
          data-testid="getting-back-in-turn-off-code-cancel"
          bitButton
          type="button"
          buttonType="secondary"
          (click)="cancel()"
        >
          {{ "keykeeperGettingBackInCancel" | i18n }}
        </button>
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperTurnOffRecoveryCodeDialogComponent {
  private readonly dialogRef =
    inject<DialogRef<KeykeeperTurnOffRecoveryCodeDialogResult | undefined>>(DialogRef);

  protected readonly rotateKeyControl = new FormControl<boolean>(false, { nonNullable: true });

  static async open(
    dialogService: DialogService,
  ): Promise<KeykeeperTurnOffRecoveryCodeDialogResult | null> {
    const ref = dialogService.open<KeykeeperTurnOffRecoveryCodeDialogResult | string | undefined>(
      KeykeeperTurnOffRecoveryCodeDialogComponent,
    );
    const result = await firstValueFrom(ref.closed);
    if (result == null || typeof result === "string") {
      return null;
    }
    return result;
  }

  protected confirm(): void {
    void this.dialogRef.close({
      confirmed: true,
      rotateKey: this.rotateKeyControl.value,
    });
  }

  protected cancel(): void {
    void this.dialogRef.close(undefined);
  }
}
