// Keykeeper: "Forgot your master password?" (DESIGN.md, "The recovery code
// (D47.1)", "Using it", step 1), opened from the sign-in page and the lock
// screen, and in the web vault from the extension's. Only the first part of
// the design ships, so its one button is "Use my recovery code"; "Ask a
// helper" comes with the second. Under it, what someone without a code can
// do, the same words whatever the address is: the page asks the server
// nothing, so it can't say whether there's an account, or whether it has a
// code.

import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { KeykeeperWhoCanHelpComponent } from "@bitwarden/angular/auth/keykeeper/who-can-help.component";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { ButtonModule, LinkModule, TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { KeykeeperRecoveryBannerComponent } from "./keykeeper-recovery-banner.component";
import { KEYKEEPER_RECOVERY_ROUTES, KeykeeperRecoveryService } from "./keykeeper-recovery.service";

@Component({
  selector: "auth-keykeeper-forgot-master-password",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    I18nPipe,
    ButtonModule,
    KeykeeperRecoveryBannerComponent,
    KeykeeperWhoCanHelpComponent,
    LinkModule,
    RouterLink,
    TypographyModule,
  ],
  template: `
    <div data-testid="keykeeper-forgot-master-password">
      <auth-keykeeper-recovery-banner [email]="email()" />

      @if (email()) {
        <p
          bitTypography="body1"
          class="tw-mb-6 tw-break-all tw-text-center tw-text-fg-body-subtle"
          data-testid="keykeeper-forgot-email"
        >
          {{ email() }}
        </p>
      }

      <button
        type="button"
        bitButton
        block
        buttonType="primary"
        data-testid="keykeeper-forgot-use-code"
        (click)="useRecoveryCode()"
      >
        {{ "keykeeperRecoveryUseMyCode" | i18n }}
      </button>

      <section class="tw-mt-6" data-testid="keykeeper-forgot-no-code">
        <h2 bitTypography="h5">{{ "keykeeperForgotNoCode" | i18n }}</h2>
        <ul class="tw-mb-4 tw-list-disc tw-space-y-2 tw-ps-5">
          <li>{{ "keykeeperForgotAskCompany" | i18n }}</li>
          <li>{{ "keykeeperForgotAskEmergencyContact" | i18n }}</li>
          <li>{{ "keykeeperForgotOtherDevice" | i18n }}</li>
        </ul>
        <p bitTypography="body1">
          {{ "keykeeperForgotNobody" | i18n }}
          <auth-keykeeper-who-can-help with="start-over" />
        </p>
      </section>

      <a bitLink routerLink="/login" data-testid="keykeeper-forgot-back">{{
        "keykeeperBackToSignIn" | i18n
      }}</a>
    </div>
  `,
})
export class KeykeeperForgotMasterPasswordComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly recovery = inject(KeykeeperRecoveryService);

  protected readonly email = signal("");

  async ngOnInit(): Promise<void> {
    // What a request's release gave goes once the request has ended.
    void this.recovery.sweep();
    const params = await firstValueFrom(this.route.queryParams);
    const email = typeof params?.email === "string" ? params.email.trim() : "";
    this.email.set(email.includes("@") ? email : "");
  }

  protected async useRecoveryCode(): Promise<void> {
    this.recovery.begin(this.email(), "code");
    await this.router.navigate([KEYKEEPER_RECOVERY_ROUTES.code]);
  }
}
