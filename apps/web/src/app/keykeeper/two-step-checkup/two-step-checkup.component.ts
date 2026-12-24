// Keykeeper: the second step's check-up on the vault page (DESIGN.md,
// "Two-step login at sign-up (D47.2)", "The check-up, a week later"): one line,
// "Check your second step still works", with Check it and Not now, as a
// one-line banner like the two-step nudge's, in its place while it's due
// (KeykeeperTwoStepNudgeComponent decides which shows). Check it opens the
// check (KeykeeperTwoStepCheckupDialogComponent), and the line goes once it
// works; Not now hides it on this device until the next day.

import { ChangeDetectionStrategy, Component, inject, input, output } from "@angular/core";

import { KeykeeperTwoStepCheckup, TwoStepCheckupDue } from "@bitwarden/admin-console/common";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { BannerModule, DialogService, LinkModule } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";
import { I18nPipe } from "@bitwarden/ui-common";

import { KeykeeperTwoStepCheckupDialogComponent } from "./two-step-checkup-dialog.component";

@Component({
  selector: "app-keykeeper-two-step-checkup",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BannerModule, I18nPipe, LinkModule],
  template: `
    <bit-banner
      variant="primary"
      icon="bwi-lock"
      [useAlertRole]="false"
      data-testid="two-step-checkup"
    >
      {{ "keykeeperTwoStepCheckupLine" | i18n }}
      <button
        type="button"
        bitLink
        linkType="secondary"
        data-testid="two-step-checkup-check-it"
        (click)="checkIt()"
      >
        {{ "keykeeperTwoStepCheckupCheckIt" | i18n }}
      </button>
      ·
      <button
        type="button"
        bitLink
        linkType="secondary"
        data-testid="two-step-checkup-not-now"
        (click)="notNow()"
      >
        {{ "keykeeperTwoStepCheckupNotNow" | i18n }}
      </button>
    </bit-banner>
  `,
})
export class KeykeeperTwoStepCheckupComponent {
  /** The check-up that's due, with the methods it can check. */
  readonly due = input.required<TwoStepCheckupDue>();
  /** The line is done here: it worked, or Not now. */
  readonly done = output<void>();

  private readonly dialogService = inject(DialogService);
  private readonly checkup = new KeykeeperTwoStepCheckup(null, {
    stateProvider: inject(StateProvider, { optional: true }),
    accountService: inject(AccountService, { optional: true }),
  });

  protected async checkIt(): Promise<void> {
    const result = await KeykeeperTwoStepCheckupDialogComponent.open(this.dialogService, {
      providers: this.due().providers,
    });
    if (result === "works") {
      this.done.emit();
    }
  }

  protected async notNow(): Promise<void> {
    this.done.emit();
    await this.checkup.notNow();
  }
}
