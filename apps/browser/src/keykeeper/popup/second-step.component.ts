// Keykeeper: the browser extension's "Add a second step" popup page after a
// personal sign-up, offering to open the web vault's `/#/keykeeper/second-step`
// page in a new tab or to skip with the server's confirm dialog (DESIGN.md,
// "Two-step login at sign-up (D47.2)").

import { ChangeDetectionStrategy, Component, inject, OnDestroy, OnInit } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { rememberSecondStepSkip } from "@bitwarden/admin-console/common";
import { KeykeeperSecondStepSkipDialogComponent } from "@bitwarden/angular/auth/keykeeper/second-step-skip/second-step-skip-dialog.component";
import { KeykeeperSecondStepHandoff } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import {
  fetchKeykeeperSecondStepConfig,
  KeykeeperSecondStepServerConfig,
  secondStepSkipConfirmText,
} from "@bitwarden/common/auth/keykeeper/second-step-config";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { UserId } from "@bitwarden/common/types/guid";
import { ButtonModule, DialogService, LinkModule, TypographyModule } from "@bitwarden/components";
import { StateProvider } from "@bitwarden/state";
import { I18nPipe } from "@bitwarden/ui-common";

import { BrowserApi } from "../../platform/browser/browser-api";

@Component({
  selector: "app-keykeeper-second-step",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, I18nPipe, LinkModule, TypographyModule],
  template: `
    <div data-testid="keykeeper-popup-second-step">
      <h1 bitTypography="h3" class="tw-mb-2" data-testid="popup-second-step-title">
        {{ "keykeeperSecondStepTitle" | i18n }}
      </h1>
      <p bitTypography="body1" class="tw-mb-5" data-testid="popup-second-step-subtitle">
        {{ "keykeeperSecondStepSubtitle" | i18n }}
      </p>
      <button
        id="keykeeper-popup-second-step_button_open-web-vault"
        data-testid="popup-second-step-open-web-vault"
        type="button"
        bitButton
        buttonType="primary"
        [block]="true"
        (click)="openInWebVault()"
      >
        {{ "keykeeperSecondStepOpenWebVault" | i18n }}
      </button>
      <div class="tw-mt-4 tw-text-center">
        <button
          id="keykeeper-popup-second-step_button_skip"
          data-testid="popup-second-step-skip"
          type="button"
          bitLink
          linkType="primary"
          (click)="skip()"
        >
          {{ "keykeeperSecondStepSkip" | i18n }}
        </button>
      </div>
    </div>
  `,
})
export class KeykeeperSecondStepComponent implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly environmentService = inject(EnvironmentService);
  private readonly apiService = inject(ApiService, { optional: true });
  private readonly accountService = inject(AccountService, { optional: true });
  private readonly stateProvider = inject(StateProvider, { optional: true });
  private readonly dialogService = inject(DialogService);
  private readonly i18nService = inject(I18nService);
  private readonly handoff = inject(KeykeeperSecondStepHandoff, { optional: true });

  private readonly held: {
    strict: boolean;
    activeUserId: UserId | null;
    serverConfigPromise: Promise<KeykeeperSecondStepServerConfig> | null;
  } = {
    strict: false,
    activeUserId: null,
    serverConfigPromise: null,
  };

  async ngOnInit(): Promise<void> {
    const account =
      this.accountService != null ? await firstValueFrom(this.accountService.activeAccount$) : null;
    this.held.activeUserId = account?.id ?? null;
    const handed = this.handoff?.get();
    if (handed != null && (handed.userId == null || handed.userId === this.held.activeUserId)) {
      this.held.strict = handed.strict === true;
    }
  }

  ngOnDestroy(): void {
    this.handoff?.clear();
  }

  protected async openInWebVault(): Promise<void> {
    const environment = await firstValueFrom(this.environmentService.environment$);
    const webVaultUrl = environment.getWebVaultUrl().replace(/\/+$/, "");
    await BrowserApi.createNewTab(`${webVaultUrl}/#/keykeeper/second-step`);
    this.handoff?.clear();
    await this.router.navigate(["/vault"]);
  }

  protected async skip(): Promise<void> {
    this.held.serverConfigPromise ??= fetchKeykeeperSecondStepConfig(this.apiService);
    const config = await this.held.serverConfigPromise;
    const body = secondStepSkipConfirmText({ ...config, strict: this.held.strict }, (k) =>
      this.i18nService.t(k),
    );
    const confirmed = await KeykeeperSecondStepSkipDialogComponent.confirmSkip(
      this.dialogService,
      body,
    );
    if (!confirmed) {
      return;
    }

    const userId =
      this.held.activeUserId ??
      (this.accountService != null
        ? ((await firstValueFrom(this.accountService.activeAccount$))?.id ?? null)
        : null);
    if (userId != null && this.stateProvider != null) {
      try {
        await rememberSecondStepSkip(this.stateProvider, userId);
      } catch {
        // Never block moving on to the vault if storage fails.
      }
    }
    this.handoff?.clear();
    await this.router.navigate(["/vault"]);
  }
}
