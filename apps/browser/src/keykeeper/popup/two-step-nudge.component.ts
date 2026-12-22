import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperMspRequests,
  KeykeeperTwoStepNudge,
  TWO_STEP_NUDGE,
  TwoStepShownKind,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { ButtonModule, CalloutModule } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import { BrowserApi } from "../../platform/browser/browser-api";

type ShownNudge = {
  kind: TwoStepShownKind;
  title: string | null;
  text: string;
};

/**
 * Keykeeper: in the popup's vault, a nudge about two-step login for someone
 * no rule requires it of: to set it up, for someone with none at all (or, from
 * 7 days after skipping at sign-up on this device, the week-after reminder
 * line in its place), or to add a stronger method, for someone whose only
 * second step is email codes; with a way to the web vault's two-step settings.
 * "Not now" forgets a sign-up skip on this device, or hides the usual nudges
 * for 90 days on every device, the web vault included. It never blocks
 * anything: nothing shows when the server can't be asked. See DESIGN.md, "A
 * nudge for everyone else" and "Two-step login at sign-up (D47.2)".
 */
@Component({
  selector: "app-keykeeper-two-step-nudge",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule],
  template: `
    @if (shown(); as entry) {
      <bit-callout
        type="info"
        [title]="entry.title"
        class="tw-mb-3 tw-block"
        data-testid="two-step-nudge"
        [attr.data-nudge]="entry.kind"
      >
        <p class="tw-mb-2">{{ entry.text }}</p>
        <div class="tw-flex tw-flex-wrap tw-gap-2">
          <button bitButton buttonType="primary" type="button" (click)="setUp()">
            {{ words.setUp }}
          </button>
          <button bitButton buttonType="secondary" type="button" (click)="notNow()">
            {{ words.notNow }}
          </button>
        </div>
      </bit-callout>
    }
  `,
})
export class KeykeeperTwoStepNudgeComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly twoStepNudge = new KeykeeperTwoStepNudge(
    new KeykeeperMspRequests(this.apiService),
    {
      stateProvider: inject(StateProvider, { optional: true }),
      accountService: inject(AccountService, { optional: true }),
      apiService: this.apiService,
    },
  );
  private readonly environmentService = inject(EnvironmentService);
  protected readonly shown = signal<ShownNudge | null>(null);
  protected readonly words = TWO_STEP_NUDGE;

  async ngOnInit() {
    const kind = await this.twoStepNudge.load();
    const text = this.twoStepNudge.text;
    this.shown.set(
      kind != null && text != null ? { kind, title: this.twoStepNudge.title, text } : null,
    );
  }

  protected async setUp() {
    const environment = await firstValueFrom(this.environmentService.environment$);
    await BrowserApi.createNewTab(`${environment.getWebVaultUrl()}/#/settings/security/two-factor`);
  }

  protected async notNow() {
    this.shown.set(null);
    await this.twoStepNudge.notNow();
  }
}
