import { AsyncPipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { map } from "rxjs";

import { KeykeeperNewAccountsClosedComponent } from "@bitwarden/angular/auth/keykeeper/new-accounts-closed.component";
import { DefaultServerSettingsService } from "@bitwarden/common/platform/services/default-server-settings.service";
import { LinkModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { BrowserApi } from "../../platform/browser/browser-api";
import { WORK_SETUP, WorkSetupStart } from "../work-setup";
import { firstScreenLines } from "../work-setup-outcome";

/**
 * Keykeeper: under the extension's sign-in, how someone new gets an account
 * (DESIGN.md, "The look" and "New accounts on a closed server"): on a server
 * that lets people sign up, they create one; on one that doesn't, it says so
 * and who to ask. Nothing shows until the server's settings are in, so the
 * link is never offered on a server that would turn it down.
 */
@Component({
  selector: "app-keykeeper-login-secondary-content",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AsyncPipe, I18nPipe, LinkModule, RouterLink, KeykeeperNewAccountsClosedComponent],
  template: `
    <!-- Keykeeper: on a computer the install command set up, the invitation first (D60). -->
    @if (command(); as c) {
      <div class="tw-mb-3 tw-text-center" data-testid="keykeeper-install-first">
        <p class="tw-m-0 tw-font-semibold" data-testid="keykeeper-install-invitation">
          {{ c.invitation }}
        </p>
        <a bitLink [routerLink]="c.route" data-testid="keykeeper-install-set-up">{{ c.setUp }}</a>
      </div>
    }
    @switch (newAccounts$ | async) {
      @case ("open") {
        <p class="tw-m-0 tw-text-center tw-text-sm tw-text-muted" data-testid="keykeeper-new-here">
          {{ "keykeeperNewHere" | i18n }}
          <a bitLink routerLink="/signup" data-testid="login-create-account-link">{{
            "createAccount" | i18n
          }}</a>
        </p>
      }
      @case ("closed") {
        <p class="tw-m-0 tw-text-center tw-text-sm tw-text-muted">
          <auth-keykeeper-new-accounts-closed reason="closed"></auth-keykeeper-new-accounts-closed>
        </p>
      }
    }
  `,
})
export class KeykeeperLoginSecondaryContentComponent implements OnInit {
  /**
   * On a computer the install command set up (DESIGN.md, "Joining without
   * typing or clicking (D60)"): first, open the invitation the company
   * emailed; without one, set up with a work email. Null elsewhere.
   */
  protected readonly command = signal<ReturnType<typeof firstScreenLines> | null>(null);

  async ngOnInit() {
    try {
      const answer = await BrowserApi.sendMessageWithResponse<{ result?: WorkSetupStart | null }>(
        WORK_SETUP,
        { step: "start" },
      );
      const start = answer?.result ?? null;
      this.command.set(start == null ? null : firstScreenLines(start));
    } catch {
      // No command, or its server can't be reached: the sign-in page as before.
    }
  }

  protected readonly newAccounts$ = inject(
    DefaultServerSettingsService,
  ).isUserRegistrationDisabled$.pipe(
    map((disabled) => (disabled ? ("closed" as const) : ("open" as const))),
  );
}
