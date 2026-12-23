// Keykeeper: one-line dismissible notices over the vault (web vault and
// extension popup) for what ended in the last 7 days (`recent`), a sign-in
// within 90 days of a finished recovery (`KeykeeperRecovered`), and a server
// that stopped sending email (DESIGN.md, "Notices and Cancel"). A recovery
// another device finished offers "This wasn't me" with the sign-in history
// beside it.

import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";

import { BannerModule, LinkModule } from "@bitwarden/components";

import {
  KeykeeperRecoveryBanner,
  KeykeeperRecoveryNoticesService,
} from "./recovery-notices.service";

@Component({
  selector: "auth-keykeeper-recovery-banners",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BannerModule, LinkModule],
  template: `
    @for (banner of banners(); track banner.key) {
      <bit-banner
        variant="warning"
        icon="bwi-exclamation-triangle"
        [useAlertRole]="false"
        (dismiss)="dismiss(banner)"
        data-testid="keykeeper-recovery-banner"
        [attr.data-kind]="banner.kind"
      >
        {{ banner.sentence }}
        @if (banner.actionLabel) {
          <button
            id="recovery-banner_button_action"
            type="button"
            bitLink
            linkType="secondary"
            data-testid="keykeeper-recovery-banner-action"
            (click)="act(banner)"
          >
            {{ banner.actionLabel }}
          </button>
        }
        @if (banner.historyLabel) {
          <button
            id="recovery-banner_button_history"
            type="button"
            bitLink
            linkType="secondary"
            data-testid="keykeeper-recovery-banner-history"
            (click)="act(banner, 'history')"
          >
            {{ banner.historyLabel }}
          </button>
        }
      </bit-banner>
    }
  `,
})
export class KeykeeperRecoveryBannersComponent {
  private readonly noticesService = inject(KeykeeperRecoveryNoticesService, { optional: true });

  protected readonly banners =
    this.noticesService?.banners ?? signal<KeykeeperRecoveryBanner[]>([]).asReadonly();

  protected dismiss(banner: KeykeeperRecoveryBanner): void {
    this.noticesService?.dismissBanner(banner.key);
  }

  protected async act(
    banner: KeykeeperRecoveryBanner,
    which: "action" | "history" = "action",
  ): Promise<void> {
    await this.noticesService?.actOnBanner(banner, which);
  }
}
