import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperMspRequests,
  KeykeeperTwoStepCheckup,
  KeykeeperTwoStepNudge,
  TWO_STEP_NUDGE,
  TwoStepCheckupDue,
  TwoStepShownKind,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { ButtonModule, CalloutModule } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";

import { BrowserApi } from "../../platform/browser/browser-api";

import { KeykeeperTwoStepCheckupComponent } from "./two-step-checkup.component";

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
 *
 * While the second step's check-up is due, its line shows here instead, and
 * the nudge doesn't: the two never show at once ("The check-up, a week later").
 */
@Component({
  selector: "app-keykeeper-two-step-nudge",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule, KeykeeperTwoStepCheckupComponent],
  template: `
    @if (checkup(); as due) {
      <app-keykeeper-two-step-checkup [due]="due" (done)="checkup.set(null)" />
    } @else if (shown(); as entry) {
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
  private readonly stateProvider = inject(StateProvider, { optional: true });
  private readonly accountService = inject(AccountService, { optional: true });
  private readonly twoStepNudge = new KeykeeperTwoStepNudge(
    new KeykeeperMspRequests(this.apiService),
    {
      stateProvider: this.stateProvider,
      accountService: this.accountService,
      apiService: this.apiService,
    },
  );
  private readonly twoStepCheckup = new KeykeeperTwoStepCheckup(this.apiService, {
    stateProvider: this.stateProvider,
    accountService: this.accountService,
  });
  private readonly environmentService = inject(EnvironmentService);
  protected readonly checkup = signal<TwoStepCheckupDue | null>(null);
  protected readonly shown = signal<ShownNudge | null>(null);
  protected readonly words = TWO_STEP_NUDGE;
  private readonly asked = signal(false);

  /** Whether the nudge or the check-up shows; null until it's known. */
  readonly showing = computed(() =>
    this.asked() ? this.checkup() != null || this.shown() != null : null,
  );

  async ngOnInit() {
    try {
      await this.load();
    } finally {
      this.asked.set(true);
    }
  }

  private async load() {
    const due = await this.twoStepCheckup.load();
    if (due != null) {
      this.checkup.set(due);
      return;
    }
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
