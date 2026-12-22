import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { ActivatedRoute } from "@angular/router";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";

import { HeaderModule } from "../../layouts/header/header.module";
import { SharedModule } from "../../shared";

import { getOrgComputers, getOrgRollout, RolloutComputers, RolloutPage } from "./rollout";
import { KeykeeperRolloutCardComponent } from "./rollout-card.component";
import { KeykeeperRolloutPeopleComponent } from "./rollout-people.component";

/** The organization in the page's address, from the nearest route that names it. */
function organizationIdOf(route: ActivatedRoute): string | null {
  for (let r: ActivatedRoute | null = route; r != null; r = r.parent) {
    const id = r.snapshot?.paramMap.get("organizationId");
    if (id) {
      return id;
    }
  }
  return null;
}

/**
 * Keykeeper: an organization's Rollout page, in its admin console's
 * Reporting (DESIGN.md, "Rollout"): who's invited, waiting, and joined, set
 * up, using it, stopped, or never started, then each person. For owners,
 * admins, and custom roles with Access reports: it loads no items, so a role
 * that only sees reports opens no password here. Weak and reused passwords
 * and computers are for owners and admins; a custom role's card says so.
 */
@Component({
  selector: "app-keykeeper-org-rollout",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SharedModule,
    HeaderModule,
    KeykeeperRolloutCardComponent,
    KeykeeperRolloutPeopleComponent,
  ],
  template: `
    <app-header></app-header>
    <bit-container>
      <p bitTypography="body1">
        Who's using it, and whom to go and help.
        <a
          bitLink
          [href]="guide"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="rollout-guide"
          >How to run a rollout</a
        >
      </p>
      @if (loading()) {
        <bit-icon name="bwi-spinner" class="bwi-spin tw-text-muted" title="Loading"></bit-icon>
      } @else if (error(); as message) {
        <bit-callout
          type="danger"
          title="Couldn't load the Rollout page"
          data-testid="rollout-error"
        >
          <p>{{ message }}</p>
          <button bitButton buttonType="primary" type="button" (click)="load()">Try again</button>
        </bit-callout>
      } @else if (page(); as p) {
        <app-keykeeper-rollout-card [summary]="p" [computers]="computers()" [wide]="true" />
        <h2 bitTypography="h3" class="tw-mt-6">People</h2>
        <app-keykeeper-rollout-people [page]="p" />
      }
    </bit-container>
  `,
})
export class KeykeeperOrgRolloutComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly apiService = inject(ApiService);
  private readonly logService = inject(LogService);

  /** The website's rollout guide for a company running its own. */
  protected readonly guide = inject(I18nService).t("keykeeperBusinessRolloutGuide");
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly page = signal<RolloutPage | null>(null);
  protected readonly computers = signal<RolloutComputers | null>(null);

  async ngOnInit() {
    await this.load();
  }

  protected async load() {
    const organizationId = organizationIdOf(this.route);
    this.loading.set(true);
    this.error.set(null);
    try {
      if (organizationId == null) {
        throw new Error("No organization in the page's address.");
      }
      const page = await getOrgRollout(this.apiService, organizationId);
      this.page.set(page);
      // Computers are for owners and admins, where the server has the
      // extension inventory: the server sends `health` only to them.
      if (page.health != null) {
        this.computers.set(
          await getOrgComputers(this.apiService, organizationId).catch((e: unknown): null => {
            this.logService.error(e);
            return null;
          }),
        );
      }
    } catch (e) {
      this.logService.error(e);
      this.error.set(plainErrorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
