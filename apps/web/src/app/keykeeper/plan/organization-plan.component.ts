import { ChangeDetectionStrategy, Component, effect, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { combineLatest, map, switchMap } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { SyncService } from "@bitwarden/common/platform/sync";

import { HeaderModule } from "../../layouts/header/header.module";
import { SharedModule } from "../../shared";

import { lookAtOrganizationPlan, organizationPlan } from "./plan-api";
import { KeykeeperPlanViewComponent } from "./plan-view.component";

/** How often the page asks whether a payment for Families has settled, while one is under way. */
export const FAMILIES_PENDING_CHECK_MS = 10_000;

/**
 * Keykeeper: an organization's Plan page, in the admin console where
 * upstream's Billing pages were (DESIGN.md, "Plans and billing"), for its
 * owners and whoever manages its plan. A client of an MSP says "Covered by"
 * and the MSP's name, and has no button: the pool is paid for in the MSP
 * console.
 *
 * While a payment for Families is under way, the page asks the server at
 * once, every few seconds, and whenever its window comes back into focus,
 * whether it has settled (for whoever may pay, by having the server ask the
 * provider); once it has, it syncs, so the page (and everything else the sync
 * carries) shows the plan as it is. Told it's not theirs to see any more, it
 * syncs and stops.
 */
@Component({
  selector: "app-keykeeper-organization-plan",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SharedModule, HeaderModule, KeykeeperPlanViewComponent],
  template: `
    <app-header></app-header>
    <bit-container>
      @if (organization(); as org) {
        @if (org.keykeeperPlan.enforced ? org.keykeeperPlan : null; as plan) {
          <app-keykeeper-plan-view
            [plan]="plan"
            [whose]="{ kind: 'organization', id: org.id, name: org.name }"
          />
        }
      }
    </bit-container>
  `,
})
export class KeykeeperOrganizationPlanComponent {
  private readonly organizationService = inject(OrganizationService);
  private readonly apiService = inject(ApiService);
  private readonly syncService = inject(SyncService);

  constructor() {
    effect((onCleanup) => {
      const org = this.organization();
      const plan = org?.keykeeperPlan;
      if (org == null || plan?.enforced !== true || plan.familiesPending !== true) {
        return;
      }
      const orgId = org.id;
      // Whoever may pay has the server ask the provider (at most once a
      // minute), so a payment whose webhook is late still shows; anyone else
      // reads what the server has.
      const read = plan.canPay
        ? () => lookAtOrganizationPlan(this.apiService, orgId)
        : () => organizationPlan(this.apiService, orgId);
      let asking = false;
      let done = false;
      const stop = () => {
        done = true;
        clearInterval(every);
        window.removeEventListener("focus", onFocus);
      };
      const settled = async () => {
        if (asking || done) {
          return;
        }
        asking = true;
        try {
          const now = await read();
          if (now.enforced !== true || now.familiesPending !== true) {
            stop();
            await this.syncService.fullSync(true);
          }
        } catch (e) {
          // Not found: no longer theirs to see (removed, demoted, or an MSP
          // covers it now). The sync says so, and the page stops asking.
          if ((e as { statusCode?: number })?.statusCode === 404) {
            stop();
            await this.syncService.fullSync(true).catch((): void => {
              // The next sync says so.
            });
          }
          // Anything else: asked again at the next check.
        } finally {
          asking = false;
        }
      };
      const every = setInterval((): void => {
        void settled();
      }, FAMILIES_PENDING_CHECK_MS);
      const onFocus = (): void => {
        void settled();
      };
      window.addEventListener("focus", onFocus);
      // And at once, for someone just back from the provider's page.
      void settled();
      onCleanup(stop);
    });
  }

  protected readonly organization = toSignal(
    combineLatest([
      inject(AccountService).activeAccount$.pipe(
        getUserId,
        switchMap((userId) => this.organizationService.organizations$(userId)),
      ),
      inject(ActivatedRoute).paramMap,
    ]).pipe(
      map(
        ([organizations, params]) =>
          organizations.find((org) => org.id === params.get("organizationId")) ?? null,
      ),
    ),
  );
}
