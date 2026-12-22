import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

import { CardComponent } from "@bitwarden/components";

import { SharedModule } from "../../shared";

import { barSegments, rolloutGroups, RolloutComputers, RolloutSummary, usingLine } from "./rollout";

/**
 * Keykeeper: one organization's Rollout card (DESIGN.md, "Rollout"): its
 * numbers first, in groups, each with its one line under the pointer and to
 * screen readers, then its bar of who's using it, who stopped, who never
 * started, and who's waiting, with the same in words above it. The MSP console shows one per
 * client; an organization's own page shows its one.
 */
@Component({
  selector: "app-keykeeper-rollout-card",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule, CardComponent],
  template: `
    @let s = summary();
    <bit-card data-testid="rollout-card" [attr.data-organization]="s.organizationId">
      @if (heading()) {
        <h3 bitTypography="h4" class="tw-mb-1" data-testid="rollout-card-name">{{ s.name }}</h3>
      }
      <div class="tw-mt-2 tw-grid tw-gap-x-6 tw-gap-y-4" [style.grid-template-columns]="columns()">
        @for (group of groups(); track group.title) {
          <section [attr.aria-label]="group.title" data-testid="rollout-group">
            <h4 class="tw-mb-1 tw-text-sm tw-font-semibold tw-text-main">{{ group.title }}</h4>
            @if (group.numbers.length > 0) {
              <div class="tw-flex tw-flex-wrap tw-gap-x-5 tw-gap-y-2">
                @for (n of group.numbers; track n.key) {
                  <div
                    class="tw-flex tw-flex-col"
                    [title]="n.explain"
                    data-testid="rollout-number"
                    [attr.data-number]="n.key"
                  >
                    <span class="tw-text-2xl tw-font-semibold tw-leading-tight tw-text-main">{{
                      n.value
                    }}</span>
                    <span class="tw-text-xs tw-text-muted">{{ n.label }}</span>
                    <span class="tw-sr-only">{{ n.explain }}</span>
                  </div>
                }
              </div>
            }
            @if (group.note) {
              <p class="tw-mb-0 tw-mt-1 tw-text-xs tw-text-muted" data-testid="rollout-group-note">
                {{ group.note }}
              </p>
            }
          </section>
        }
      </div>
      <p
        bitTypography="body1"
        class="tw-mb-2 tw-mt-4 tw-font-semibold"
        data-testid="rollout-using-line"
      >
        {{ line() }}
      </p>
      @if (segments().length > 0) {
        <div
          class="tw-flex tw-h-3 tw-w-full tw-overflow-hidden tw-rounded-full tw-bg-secondary-100"
          role="img"
          [attr.aria-label]="barLabel()"
          data-testid="rollout-bar"
        >
          @for (segment of segments(); track segment.key) {
            <div
              [class]="segment.color"
              [style.width.%]="segment.percent"
              [title]="segment.label + ': ' + segment.count"
              [attr.data-segment]="segment.key"
            ></div>
          }
        </div>
        <ul class="tw-mb-0 tw-mt-2 tw-flex tw-list-none tw-flex-wrap tw-gap-x-4 tw-gap-y-1 tw-p-0">
          @for (segment of segments(); track segment.key) {
            <li class="tw-flex tw-items-center tw-gap-1 tw-text-sm tw-text-muted">
              <span
                class="tw-inline-block tw-size-2 tw-shrink-0 tw-rounded-full"
                [class]="segment.color"
                aria-hidden="true"
              ></span>
              {{ segment.label }} {{ segment.count }}
            </li>
          }
        </ul>
      }
      <ng-content></ng-content>
    </bit-card>
  `,
})
export class KeykeeperRolloutCardComponent {
  readonly summary = input.required<RolloutSummary>();
  /** Null where the server has no extension inventory (or it couldn't be read). */
  readonly computers = input<RolloutComputers | null>(null);
  /** The organization's name on the card, as the MSP console shows it. */
  readonly heading = input(false);
  /** Groups side by side: two on a client's card, three on an organization's page. */
  readonly wide = input(false);

  protected readonly line = computed(() => usingLine(this.summary()));
  protected readonly segments = computed(() => barSegments(this.summary()));
  protected readonly groups = computed(() => rolloutGroups(this.summary(), this.computers()));
  protected readonly columns = computed(() =>
    this.wide() ? "repeat(auto-fill, minmax(14rem, 1fr))" : "repeat(2, minmax(0, 1fr))",
  );
  protected readonly barLabel = computed(() =>
    this.segments()
      .map((segment) => `${segment.label}: ${segment.count}`)
      .join(", "),
  );
}
