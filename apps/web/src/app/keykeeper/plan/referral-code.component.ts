import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from "@angular/core";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { KeykeeperPlanEnforced } from "@bitwarden/common/billing/keykeeper/keykeeper-plan";
import { PlanWhose } from "@bitwarden/common/billing/keykeeper/plan-words";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { ToastService } from "@bitwarden/components";

import { SharedModule } from "../../shared";

import { KeykeeperReferralCode, referralCode, referralLink } from "./referral-code";

/**
 * Keykeeper: a plan's referral code on the Plan page, for whoever manages the
 * plan (DESIGN.md, "Perks, referral codes and the price lock", "Words on each
 * screen"): the code, Copy, Copy link (the web vault's sign-up page with the
 * code filled in), and the share of what a referred customer pays. It's asked
 * for only where the plan says the person manages it; a plan that isn't
 * paying has no code, and the server's 404 for anyone else shows nothing.
 */
@Component({
  selector: "app-keykeeper-referral-code",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @if (referral(); as r) {
      <div class="tw-mb-8 tw-max-w-3xl" data-testid="keykeeper-referral">
        <p bitTypography="body1" class="tw-mb-2" data-testid="keykeeper-referral-code">
          {{ "keykeeperReferralCode" | i18n: r.code }}
        </p>
        <div class="tw-flex tw-flex-wrap tw-gap-2">
          <button
            bitButton
            buttonType="secondary"
            type="button"
            data-testid="keykeeper-referral-copy"
            (click)="copyCode(r)"
          >
            {{ "keykeeperReferralCopy" | i18n }}
          </button>
          <button
            bitButton
            buttonType="secondary"
            type="button"
            data-testid="keykeeper-referral-copy-link"
            (click)="copyLink(r)"
          >
            {{ "keykeeperReferralCopyLink" | i18n }}
          </button>
        </div>
        @if (r.sharePercent > 0) {
          <p bitTypography="body2" class="tw-mt-2 tw-mb-0" data-testid="keykeeper-referral-share">
            {{ "keykeeperReferralShare" | i18n: percent(r) }}
          </p>
        }
      </div>
    }
  `,
})
export class KeykeeperReferralCodeComponent {
  private readonly apiService = inject(ApiService);
  private readonly i18n = inject(I18nService);
  private readonly platformUtils = inject(PlatformUtilsService);
  private readonly toastService = inject(ToastService);

  readonly plan = input.required<KeykeeperPlanEnforced>();
  readonly whose = input.required<PlanWhose>();

  protected readonly referral = signal<KeykeeperReferralCode | null>(null);
  /** Which asking is the latest, so an earlier answer never replaces it. */
  private readonly asking = { latest: 0 };

  constructor() {
    effect(() => {
      const plan = this.plan();
      const whose = this.whose();
      const asking = ++this.asking.latest;
      if (!plan.canManage) {
        this.referral.set(null);
        return;
      }
      void referralCode(this.apiService, whose).then(
        (referral) => {
          if (asking === this.asking.latest) {
            this.referral.set(referral);
          }
        },
        () => {
          // Not theirs (404), or not reachable: no code to show.
          if (asking === this.asking.latest) {
            this.referral.set(null);
          }
        },
      );
    });
  }

  /** "20", or "12.5". */
  protected percent(referral: KeykeeperReferralCode): string {
    return String(referral.sharePercent);
  }

  protected copyCode(referral: KeykeeperReferralCode) {
    this.platformUtils.copyToClipboard(referral.code);
    this.toastService.showToast({
      variant: "success",
      message: this.i18n.t("keykeeperReferralCodeCopied"),
    });
  }

  /** The vault's own address, as this page was opened at, with its sign-up page and the code. */
  protected copyLink(referral: KeykeeperReferralCode) {
    const vault = `${window.location.origin}${window.location.pathname}`;
    this.platformUtils.copyToClipboard(referralLink(vault, referral.code));
    this.toastService.showToast({
      variant: "success",
      message: this.i18n.t("keykeeperReferralLinkCopied"),
    });
  }
}
