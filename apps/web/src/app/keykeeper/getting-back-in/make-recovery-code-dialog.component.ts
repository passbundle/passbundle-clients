// Keykeeper: dialog for making a recovery code in Settings, Security, "Getting back in"
// (DESIGN.md, "The recovery code (D47.1)", "In Settings"). Reuses sign-up's
// 12-word recovery code sheet and two-word check with the account's current user key.
// When replacing an old sheet it offers a key change first (unticked by default):
// ticked, no sheet is made here, since the key change shows a new sheet for the new
// key itself (DESIGN.md, "A key change makes a new code (R1)"), and one sheet is enough.

import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperNewRecoveryCode,
  KeykeeperRecoveryCodeStepComponent,
} from "@bitwarden/auth/angular";
import { UserKey } from "@bitwarden/common/types/key";
import {
  ButtonModule,
  CheckboxModule,
  DIALOG_DATA,
  DialogModule,
  DialogRef,
  DialogService,
  FormFieldModule,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export type KeykeeperMakeRecoveryCodeDialogData = {
  email: string;
  userKey: UserKey;
  sendsEmail: boolean;
  replacing: boolean;
};

export type KeykeeperMakeRecoveryCodeDialogResult =
  | { code: KeykeeperNewRecoveryCode; rotateKey: false }
  /** The person asked for a key change, which makes the new sheet itself. */
  | { code: null; rotateKey: true };

@Component({
  selector: "app-keykeeper-make-recovery-code-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    CheckboxModule,
    DialogModule,
    FormFieldModule,
    I18nPipe,
    KeykeeperRecoveryCodeStepComponent,
    ReactiveFormsModule,
    TypographyModule,
  ],
  template: `
    <bit-dialog
      dialogSize="large"
      [title]="
        (data.replacing ? 'keykeeperGettingBackInMakeNewCode' : 'keykeeperGettingBackInMakeCode')
          | i18n
      "
      data-testid="getting-back-in-make-code-dialog"
    >
      <ng-container bitDialogContent>
        @if (offering()) {
          <p
            bitTypography="body1"
            class="tw-mb-4"
            data-testid="getting-back-in-old-code-stops-working"
          >
            {{ "keykeeperGettingBackInOldCodeStopsWorking" | i18n }}
          </p>
          <div data-testid="getting-back-in-key-change-offer">
            <p bitTypography="body2" class="tw-mb-3 tw-text-fg-body">
              {{ "keykeeperGettingBackInKeyChangeOffer" | i18n }}
            </p>
            <bit-form-control disableMargin>
              <input
                id="getting-back-in-make-code_checkbox_rotate-key"
                data-testid="getting-back-in-rotate-key"
                type="checkbox"
                bitCheckbox
                [formControl]="rotateKeyControl"
              />
              <bit-label>{{ "keykeeperGettingBackInKeyChangeCheckbox" | i18n }}</bit-label>
            </bit-form-control>
          </div>
          <div class="tw-mt-6 tw-flex tw-gap-2">
            <button
              type="button"
              bitButton
              buttonType="primary"
              data-testid="getting-back-in-make-code-go-on"
              (click)="goOn()"
            >
              {{ "continue" | i18n }}
            </button>
            <button type="button" bitButton buttonType="secondary" (click)="cancel()">
              {{ "cancel" | i18n }}
            </button>
          </div>
        } @else {
          <auth-keykeeper-recovery-code-step
            [email]="data.email"
            [userKey]="data.userKey"
            [sendsEmail]="data.sendsEmail"
            (back)="cancel()"
            (verifiedNewCode)="complete($event)"
          ></auth-keykeeper-recovery-code-step>
        }
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperMakeRecoveryCodeDialogComponent {
  protected readonly data = inject<KeykeeperMakeRecoveryCodeDialogData>(DIALOG_DATA);
  private readonly dialogRef =
    inject<DialogRef<KeykeeperMakeRecoveryCodeDialogResult | undefined>>(DialogRef);

  protected readonly rotateKeyControl = new FormControl<boolean>(false, { nonNullable: true });

  static async open(
    dialogService: DialogService,
    data: KeykeeperMakeRecoveryCodeDialogData,
  ): Promise<KeykeeperMakeRecoveryCodeDialogResult | null> {
    const ref = dialogService.open<
      KeykeeperMakeRecoveryCodeDialogResult | string | undefined,
      KeykeeperMakeRecoveryCodeDialogData
    >(KeykeeperMakeRecoveryCodeDialogComponent, { data });
    const result = await firstValueFrom(ref.closed);
    if (result == null || typeof result === "string") {
      return null;
    }
    return result;
  }

  /** Replacing an old sheet: the key change offer comes first. */
  protected readonly offering = signal(this.data.replacing);

  /** On from the offer: to the key change, which makes the sheet, or to a sheet here. */
  protected goOn(): void {
    if (this.rotateKeyControl.value) {
      void this.dialogRef.close({ code: null, rotateKey: true });
      return;
    }
    this.offering.set(false);
  }

  protected complete(code: KeykeeperNewRecoveryCode): void {
    void this.dialogRef.close({ code, rotateKey: false });
  }

  protected cancel(): void {
    void this.dialogRef.close(undefined);
  }
}
