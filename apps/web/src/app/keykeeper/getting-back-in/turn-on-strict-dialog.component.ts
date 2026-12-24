// Keykeeper: confirm dialog for turning Strict on in Settings, Security,
// "Getting back in" (DESIGN.md, "Strict: no way back (D54)", "Turning it on"),
// reusing sign-up's Strict warning and acknowledgment checkbox and offering a
// key change unticked by default.

import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom, startWith } from "rxjs";

import {
  ButtonModule,
  CalloutModule,
  CheckboxModule,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export type KeykeeperTurnOnStrictDialogResult = {
  confirmed: true;
  rotateKey: boolean;
};

@Component({
  selector: "app-keykeeper-turn-on-strict-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CalloutModule,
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
      [title]="'keykeeperSignUpStrictTitle' | i18n"
      data-testid="getting-back-in-turn-on-strict-dialog"
    >
      <ng-container bitDialogContent>
        <bit-callout
          type="danger"
          [title]="'keykeeperSignUpStrictWarningTitle' | i18n"
          data-testid="getting-back-in-strict-warning"
        >
          <p class="tw-mb-3">{{ "keykeeperSignUpStrictWarningBody" | i18n }}</p>
          <bit-form-control disableMargin>
            <input
              id="getting-back-in-strict_checkbox_ack"
              data-testid="getting-back-in-strict-ack"
              type="checkbox"
              bitCheckbox
              [formControl]="ackControl"
            />
            <bit-label>{{ "keykeeperSignUpStrictAck" | i18n }}</bit-label>
          </bit-form-control>
        </bit-callout>

        <div
          class="tw-mt-4 tw-border-t tw-border-solid tw-border-border-base tw-pt-4"
          data-testid="getting-back-in-key-change-offer"
        >
          <p bitTypography="body2" class="tw-mb-3 tw-text-fg-body">
            {{ "keykeeperGettingBackInKeyChangeOffer" | i18n }}
          </p>
          <bit-form-control disableMargin>
            <input
              id="getting-back-in-strict_checkbox_rotate-key"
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
          id="getting-back-in-strict_button_confirm"
          data-testid="getting-back-in-strict-confirm"
          bitButton
          type="button"
          buttonType="danger"
          [disabled]="!acknowledged()"
          (click)="confirm()"
        >
          {{ "keykeeperSignUpTurnOnStrict" | i18n }}
        </button>
        <button
          id="getting-back-in-strict_button_cancel"
          data-testid="getting-back-in-strict-cancel"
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
export class KeykeeperTurnOnStrictDialogComponent {
  private readonly dialogRef =
    inject<DialogRef<KeykeeperTurnOnStrictDialogResult | undefined>>(DialogRef);

  protected readonly ackControl = new FormControl<boolean>(false, { nonNullable: true });
  protected readonly acknowledged = toSignal(
    this.ackControl.valueChanges.pipe(startWith(this.ackControl.value)),
    { initialValue: false },
  );

  protected readonly rotateKeyControl = new FormControl<boolean>(false, { nonNullable: true });

  static async open(
    dialogService: DialogService,
  ): Promise<KeykeeperTurnOnStrictDialogResult | null> {
    const ref = dialogService.open<KeykeeperTurnOnStrictDialogResult | string | undefined>(
      KeykeeperTurnOnStrictDialogComponent,
    );
    const result = await firstValueFrom(ref.closed);
    if (result == null || typeof result === "string") {
      return null;
    }
    return result;
  }

  protected confirm(): void {
    if (!this.acknowledged()) {
      return;
    }
    void this.dialogRef.close({
      confirmed: true,
      rotateKey: this.rotateKeyControl.value,
    });
  }

  protected cancel(): void {
    void this.dialogRef.close(undefined);
  }
}
