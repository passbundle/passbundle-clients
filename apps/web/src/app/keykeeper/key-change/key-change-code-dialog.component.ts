// Keykeeper: the new recovery code a key change shows before it sends
// anything (DESIGN.md, "The recovery code (D47.1)", "A key change makes a new
// code" (R1)). Sign-up's 12-word sheet and two-word check, for the new user
// key the key change just made, with one line before it saying the old sheet
// stops working. It closes with the checked code, or with nothing when the
// person goes back, which stops the key change (KeykeeperKeyChangeRecovery).

import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperNewRecoveryCode,
  KeykeeperRecoveryCodeStepComponent,
} from "@bitwarden/auth/angular";
import { UserKey } from "@bitwarden/common/types/key";
import {
  DIALOG_DATA,
  DialogModule,
  DialogRef,
  DialogService,
  TypographyModule,
} from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

export type KeykeeperKeyChangeCodeDialogData = {
  email: string;
  /** The key change's new user key, which the code wraps. */
  userKey: UserKey;
  sendsEmail: boolean;
};

@Component({
  selector: "app-keykeeper-key-change-code-dialog",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DialogModule, I18nPipe, KeykeeperRecoveryCodeStepComponent, TypographyModule],
  template: `
    <bit-dialog
      dialogSize="large"
      [title]="'keykeeperKeyChangeCodeTitle' | i18n"
      data-testid="key-change-code-dialog"
    >
      <ng-container bitDialogContent>
        <p bitTypography="body1" class="tw-mb-4" data-testid="key-change-code-line">
          {{ "keykeeperKeyChangeCodeLine" | i18n }}
        </p>

        <auth-keykeeper-recovery-code-step
          [email]="data.email"
          [userKey]="data.userKey"
          [sendsEmail]="data.sendsEmail"
          (back)="cancel()"
          (verifiedNewCode)="complete($event)"
        ></auth-keykeeper-recovery-code-step>
      </ng-container>
    </bit-dialog>
  `,
})
export class KeykeeperKeyChangeCodeDialogComponent {
  protected readonly data = inject<KeykeeperKeyChangeCodeDialogData>(DIALOG_DATA);
  private readonly dialogRef = inject<DialogRef<KeykeeperNewRecoveryCode | undefined>>(DialogRef);

  /** The checked code for the new user key, or null when the person closed the sheet. */
  static async open(
    dialogService: DialogService,
    data: KeykeeperKeyChangeCodeDialogData,
  ): Promise<KeykeeperNewRecoveryCode | null> {
    const ref = dialogService.open<
      KeykeeperNewRecoveryCode | string | undefined,
      KeykeeperKeyChangeCodeDialogData
    >(KeykeeperKeyChangeCodeDialogComponent, { data });
    const result = await firstValueFrom(ref.closed);
    if (result == null || typeof result === "string") {
      return null;
    }
    return result;
  }

  protected complete(code: KeykeeperNewRecoveryCode): void {
    void this.dialogRef.close(code);
  }

  protected cancel(): void {
    void this.dialogRef.close(undefined);
  }
}
