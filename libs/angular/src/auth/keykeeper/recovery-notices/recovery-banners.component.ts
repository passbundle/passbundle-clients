// Keykeeper: one-line dismissible notices over the vault (web vault and
// extension popup) for what ended in the last 7 days (`recent`), a sign-in
// within 90 days of a finished recovery (`KeykeeperRecovered`), and a server
// that stopped sending email (DESIGN.md, "Notices and Cancel"). A recovery
// another device finished offers "This wasn't me" with the sign-in history
// beside it.

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  NgZone,
  signal,
} from "@angular/core";

import { BannerModule, LinkModule } from "@bitwarden/components";

import {
  KeykeeperRecoveryBanner,
  KeykeeperRecoveryNoticesService,
} from "./recovery-notices.service";

/** How often a notice that hasn't been on screen yet is looked for there. */
export const KEYKEEPER_ON_SCREEN_MS = 500;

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
        [attr.data-key]="banner.key"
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
          ·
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

  /** The extension's popup is small: one at a time, the next when it's closed. */
  readonly oneAtATime = input(false);

  private readonly all =
    this.noticesService?.banners ?? signal<KeykeeperRecoveryBanner[]>([]).asReadonly();
  protected readonly banners = computed(() =>
    this.oneAtATime() ? this.all().slice(0, 1) : this.all(),
  );

  /** Whether it has something to say; null until that's known. */
  readonly showing = this.noticesService?.showing ?? signal<boolean | null>(false).asReadonly();

  private readonly zone = inject(NgZone);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /**
   * Tells the service which notices the person has had on screen, so this
   * device doesn't show those again. One that waits for its turn, or for the
   * page to load, or under a dialog, hasn't been, and shows the next time.
   */
  private readonly watchScreen = effect((onCleanup) => {
    const waiting = new Map(this.banners().map((banner) => [banner.key, banner]));
    if (this.noticesService == null || waiting.size === 0) {
      return;
    }
    const timer = this.zone.runOutsideAngular(() =>
      setInterval(() => {
        const onScreen = this.onScreen();
        const seen = [...waiting.values()].filter((banner) => onScreen.includes(banner.key));
        if (seen.length > 0) {
          seen.forEach((banner) => waiting.delete(banner.key));
          void this.noticesService?.seen(seen);
        }
        if (waiting.size === 0) {
          clearInterval(timer);
        }
      }, KEYKEEPER_ON_SCREEN_MS),
    );
    onCleanup(() => clearInterval(timer));
  });

  /** The notices whose middle is what's drawn there, with nothing in front of it. */
  private onScreen(): string[] {
    if (document.visibilityState === "hidden") {
      return [];
    }
    return Array.from(this.host.querySelectorAll<HTMLElement>("bit-banner"))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const there = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return box.height > 0 && element.contains(there);
      })
      .map((element) => element.dataset.key ?? "");
  }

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
