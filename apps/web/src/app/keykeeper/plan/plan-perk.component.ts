import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";

import { KeykeeperPlanEnforced } from "@bitwarden/common/billing/keykeeper/keykeeper-plan";
import { planPerkWords } from "@bitwarden/common/billing/keykeeper/plan-perk-words";
import {
  dateInWords,
  PlanWhose,
  translateWith,
} from "@bitwarden/common/billing/keykeeper/plan-words";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";

import { SharedModule } from "../../shared";

/**
 * Keykeeper: a plan's perk and price lock on the Plan page, under its state
 * (DESIGN.md, "Perks, referral codes and the price lock", "Words on each
 * screen"): "Free for life, from FAMILY", and "Your price is locked: $15 a
 * year, for life". The server sends them only to whoever manages the plan;
 * while a perk is in effect it says the plan can't be paid, so there's no
 * button.
 */
@Component({
  selector: "app-keykeeper-plan-perk",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule],
  template: `
    @let w = words();
    @if (w.perk) {
      <p bitTypography="body1" class="tw-mb-1" data-testid="keykeeper-plan-perk">{{ w.perk }}</p>
    }
    @if (w.priceLock) {
      <p bitTypography="body1" class="tw-mb-1" data-testid="keykeeper-plan-price-lock">
        {{ w.priceLock }}
      </p>
    }
  `,
})
export class KeykeeperPlanPerkComponent {
  private readonly i18n = inject(I18nService);

  readonly plan = input.required<KeykeeperPlanEnforced>();
  readonly whose = input.required<PlanWhose>();

  private readonly date = dateInWords(this.i18n.translationLocale);

  protected readonly words = computed(() =>
    planPerkWords(this.plan(), this.whose(), translateWith(this.i18n), this.date),
  );
}
