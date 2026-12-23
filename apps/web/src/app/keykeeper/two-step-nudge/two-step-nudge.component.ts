import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";

import {
  KeykeeperTwoStepCheckup,
  KeykeeperTwoStepNudge,
  TWO_STEP_NUDGE,
  TwoStepCheckupDue,
  TwoStepShownKind,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { BannerModule, LinkModule } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import { KeykeeperMspApiService } from "../msp/msp-api.service";
import { KeykeeperTwoStepCheckupComponent } from "../two-step-checkup/two-step-checkup.component";

type ShownNudge = {
  kind: TwoStepShownKind;
  text: string;
};

/**
 * Keykeeper: on the vault page, a nudge about two-step login for someone no
 * rule requires it of: to set it up, for someone with none at all (or, from 7
 * days after skipping at sign-up on this device, the week-after reminder line
 * in its place), or to add a stronger method, for someone whose only second
 * step is email codes. A one-line banner, as upstream's own vault banners are,
 * so it doesn't push the list far down. "Not now" forgets a sign-up skip on
 * this device, or hides the usual nudges for 90 days on every device. It never
 * blocks anything: nothing shows when the server can't be asked. See DESIGN.md,
 * "A nudge for everyone else" and "Two-step login at sign-up (D47.2)".
 *
 * While the second step's check-up is due, its line shows here instead, and
 * the nudge doesn't: the two never show at once ("The check-up, a week later").
 */
@Component({
  selector: "app-keykeeper-two-step-nudge",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BannerModule, KeykeeperTwoStepCheckupComponent, LinkModule, RouterLink],
  template: `
    @if (checkup(); as due) {
      <app-keykeeper-two-step-checkup [due]="due" (done)="checkup.set(null)" />
    } @else if (shown(); as entry) {
      <bit-banner
        variant="primary"
        icon="bwi-lock"
        [useAlertRole]="false"
        data-testid="two-step-nudge"
        [attr.data-nudge]="entry.kind"
      >
        {{ entry.text }}
        <a bitLink linkType="secondary" routerLink="/settings/security/two-factor">{{
          words.setUp
        }}</a>
        ·
        <button type="button" bitLink linkType="secondary" (click)="notNow()">
          {{ words.notNow }}
        </button>
      </bit-banner>
    }
  `,
})
export class KeykeeperTwoStepNudgeComponent implements OnInit {
  private readonly apiService = inject(ApiService, { optional: true });
  private readonly stateProvider = inject(StateProvider, { optional: true });
  private readonly accountService = inject(AccountService, { optional: true });
  private readonly twoStepNudge = new KeykeeperTwoStepNudge(inject(KeykeeperMspApiService), {
    stateProvider: this.stateProvider,
    accountService: this.accountService,
    apiService: this.apiService,
  });
  private readonly twoStepCheckup = new KeykeeperTwoStepCheckup(this.apiService, {
    stateProvider: this.stateProvider,
    accountService: this.accountService,
  });
  protected readonly checkup = signal<TwoStepCheckupDue | null>(null);
  protected readonly shown = signal<ShownNudge | null>(null);
  protected readonly words = TWO_STEP_NUDGE;

  async ngOnInit() {
    const due = await this.twoStepCheckup.load();
    if (due != null) {
      this.checkup.set(due);
      return;
    }
    const kind = await this.twoStepNudge.load();
    const text = this.twoStepNudge.text;
    this.shown.set(kind != null && text != null ? { kind, text } : null);
  }

  protected async notNow() {
    this.shown.set(null);
    await this.twoStepNudge.notNow();
  }
}
