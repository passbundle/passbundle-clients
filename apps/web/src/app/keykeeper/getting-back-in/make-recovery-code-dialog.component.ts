// Keykeeper: dialog for making a recovery code in Settings, Security, "Getting back in"
// (DESIGN.md, "The recovery code (D47.1)", "In Settings"). Reuses sign-up's
// 12-word recovery code sheet and two-word check with the account's current user key,
// and offers an encryption key rotation (unticked by default) when replacing an old sheet.

import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperNewRecoveryCode,
  KeykeeperRecoveryCodeStepComponent,
} from "@bitwarden/auth/angular";
import { UserKey } from "@bitwarden/common/types/key";
import {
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

export type KeykeeperMakeRecoveryCodeDialogResult = {
  code: KeykeeperNewRecoveryCode;
  rotateKey: boolean;
};

@Component({
  selector: "app-keykeeper-make-recovery-code-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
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
        @if (data.replacing) {
          <p
            bitTypography="body1"
            class="tw-mb-4"
            data-testid="getting-back-in-old-code-stops-working"
          >
            {{ "keykeeperGettingBackInOldCodeStopsWorking" | i18n }}
          </p>
        }

        <auth-keykeeper-recovery-code-step
          [email]="data.email"
          [userKey]="data.userKey"
          [sendsEmail]="data.sendsEmail"
          (back)="cancel()"
          (verifiedNewCode)="complete($event)"
        ></auth-keykeeper-recovery-code-step>

        @if (data.replacing) {
          <div
            class="tw-mt-5 tw-border-t tw-border-solid tw-border-border-base tw-pt-4"
            data-testid="getting-back-in-key-change-offer"
          >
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

  protected complete(code: KeykeeperNewRecoveryCode): void {
    void this.dialogRef.close({
      code,
      rotateKey: this.data.replacing && this.rotateKeyControl.value,
    });
  }

  protected cancel(): void {
    void this.dialogRef.close(undefined);
  }
}
