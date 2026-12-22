import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { MspSummary } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";

import { HeaderModule } from "../../layouts/header/header.module";
import { SharedModule } from "../../shared";
import { browserStorage, chosenMsp, rememberedMsp } from "../msp/msp-choice";
import { readMspList } from "../msp/msp-setup";

import {
  getMspComputers,
  getMspRollout,
  getOrgRollout,
  RolloutComputers,
  RolloutPage,
  RolloutSummary,
  sortClients,
} from "./rollout";
import { KeykeeperRolloutCardComponent } from "./rollout-card.component";
import { KeykeeperRolloutPeopleComponent } from "./rollout-people.component";

/**
 * Keykeeper: the MSP console's Rollout page (DESIGN.md, "Rollout"): one card
 * per client the person sees (a client they reach where their role there sees
 * it), the clients that need help first, each opening its people. The MSP is
 * the one the console names in the address (`?msp=`), or else the one this
 * browser remembers, as the console chooses it.
 */
@Component({
  selector: "app-keykeeper-msp-rollout",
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
        Who's using it at each client, and whom to go and help: the clients that need help first.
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
      } @else if (msp() == null) {
        <p bitTypography="body1" data-testid="rollout-no-msp">
          You're not on an MSP's staff, so there are no clients to show.
          <a bitLink routerLink="/msp">Open the MSP console</a>
        </p>
      } @else if (open(); as client) {
        <button
          bitButton
          buttonType="secondary"
          type="button"
          class="tw-mb-4"
          (click)="closeClient()"
          data-testid="rollout-back"
        >
          All clients
        </button>
        <!-- The heading, numbers, and people all come from the latest page, together. -->
        @if (people(); as page) {
          <h2 bitTypography="h3" data-testid="rollout-client-name">{{ page.name }}</h2>
          <app-keykeeper-rollout-card
            [summary]="page"
            [computers]="computersOf(page.organizationId)"
            [wide]="true"
          />
          <h3 bitTypography="h4" class="tw-mt-6">People</h3>
          <app-keykeeper-rollout-people [page]="page" />
        } @else if (peopleError(); as message) {
          <h2 bitTypography="h3" data-testid="rollout-client-name">{{ client.name }}</h2>
          <p bitTypography="body2" data-testid="rollout-people-error">
            Couldn't load {{ client.name }}'s people. {{ message }}
          </p>
        } @else {
          <bit-icon name="bwi-spinner" class="bwi-spin tw-text-muted" title="Loading"></bit-icon>
        }
      } @else {
        <p class="tw-mb-4" data-testid="rollout-msp-name">
          <span bitTypography="h2" class="tw-mr-2">{{ msp()?.name }}</span>
        </p>
        @if (clients().length === 0) {
          <p bitTypography="body1" data-testid="rollout-no-clients">
            No clients to show. You see a client here where you're its owner or admin, or your role
            there can access reports.
          </p>
        } @else {
          <div
            class="tw-grid tw-gap-4"
            style="grid-template-columns: repeat(auto-fill, minmax(22rem, 1fr))"
            data-testid="rollout-clients"
          >
            @for (client of clients(); track client.organizationId) {
              <app-keykeeper-rollout-card
                [summary]="client"
                [computers]="computersOf(client.organizationId)"
                [heading]="true"
              >
                <div class="tw-mt-4">
                  <button
                    bitButton
                    buttonType="secondary"
                    type="button"
                    (click)="openClient(client)"
                    [attr.aria-label]="'See the people at ' + client.name"
                    data-testid="rollout-open-client"
                  >
                    See people
                  </button>
                </div>
              </app-keykeeper-rollout-card>
            }
          </div>
        }
      }
    </bit-container>
  `,
})
export class KeykeeperMspRolloutComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly accountService = inject(AccountService);
  private readonly route = inject(ActivatedRoute);
  private readonly logService = inject(LogService);

  /** The website's rollout guide for MSPs. */
  protected readonly guide = inject(I18nService).t("keykeeperMspRolloutGuide");
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly msp = signal<MspSummary | null>(null);
  private readonly cards = signal<RolloutSummary[]>([]);
  /** The clients, those that need help first. */
  protected readonly clients = computed(() => sortClients(this.cards()));
  /** Each client's computers, or null where the server has no extension inventory. */
  private readonly computers = signal<Map<string, RolloutComputers> | null>(null);
  /** The client whose people are open. */
  protected readonly open = signal<RolloutSummary | null>(null);
  protected readonly people = signal<RolloutPage | null>(null);
  protected readonly peopleError = signal<string | null>(null);
  /**
   * Each opening's number: an answer, or an error, counts only for the latest
   * one, so a slow answer to an earlier opening, of this client or another,
   * never replaces it.
   */
  private readonly openings = { latest: 0 };

  async ngOnInit() {
    await this.load();
  }

  protected async load() {
    this.loading.set(true);
    this.error.set(null);
    this.closeClient();
    try {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const { msps } = readMspList(
        await this.apiService.send("GET", "/keykeeper/msp", null, true, true),
      );
      const named = this.route.snapshot.queryParamMap.get("msp");
      const remembered = rememberedMsp(browserStorage(), userId);
      const msp = msps.find((m) => m.id === named) ?? chosenMsp(msps, remembered);
      this.msp.set(msp);
      if (msp == null) {
        return;
      }
      const [cards, computers] = await Promise.all([
        getMspRollout(this.apiService, msp.id),
        getMspComputers(this.apiService, msp.id).catch((e: unknown): null => {
          this.logService.error(e);
          return null;
        }),
      ]);
      this.cards.set(cards);
      this.computers.set(computers);
    } catch (e) {
      this.logService.error(e);
      this.error.set(plainErrorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  protected computersOf(organizationId: string): RolloutComputers | null {
    return this.computers()?.get(organizationId) ?? null;
  }

  /** Opens a client's people, numbers and all, from the organization's own route. */
  protected async openClient(client: RolloutSummary) {
    const opening = ++this.openings.latest;
    this.open.set(client);
    this.people.set(null);
    this.peopleError.set(null);
    try {
      const page = await getOrgRollout(this.apiService, client.organizationId);
      if (opening === this.openings.latest) {
        this.people.set(page);
      }
    } catch (e) {
      this.logService.error(e);
      if (opening === this.openings.latest) {
        this.peopleError.set(plainErrorMessage(e));
      }
    }
  }

  protected closeClient() {
    this.openings.latest++;
    this.open.set(null);
    this.people.set(null);
    this.peopleError.set(null);
  }
}
