import { Component, inject, OnInit } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { firstValueFrom, takeUntil, tap } from "rxjs";

import { OrganizationUserApiService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { getById } from "@bitwarden/common/platform/misc";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";
import {
  dayOf,
  lastUsedByAnyoneWords,
  OrgLastUsedAnswer,
  orgNotUsedIn6Months,
  orgNotUsedNote,
} from "@bitwarden/common/vault/keykeeper/last-used";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { DialogService } from "@bitwarden/components";
import { LogService } from "@bitwarden/logging";
import {
  CipherFormConfigService,
  KeykeeperItemTileComponent,
  PasswordRepromptService,
  RoutedVaultFilterBridgeService,
  RoutedVaultFilterService,
} from "@bitwarden/vault";

import {
  KeykeeperAccessReviewService,
  LoadedAccess,
} from "../../../../keykeeper/access/access-review.service";
import { notUsedPlaces } from "../../../../keykeeper/health/not-used";
import { HeaderModule } from "../../../../layouts/header/header.module";
import { SharedModule } from "../../../../shared";
import { AdminConsoleCipherFormConfigService } from "../../../../vault/org-vault/services/admin-console-cipher-form-config.service";
import { KeykeeperNotUsedReportComponent as BaseNotUsedReportComponent } from "../keykeeper-not-used-report.component";

/**
 * Keykeeper: an organization's "Not used in 6 months", in its admin console's
 * Reports, for its owners and admins (DESIGN.md, "Not used in 6 months"): its
 * logins nobody has used in 6 months by its event log, added more than 6
 * months ago, each with its shared folders and who can reach it, as
 * candidates to remove or change. When the event log doesn't reach back 6
 * months, it says so and lists nothing.
 */
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "app-org-keykeeper-not-used-report",
  templateUrl: "../keykeeper-not-used-report.component.html",
  providers: [
    {
      provide: CipherFormConfigService,
      useClass: AdminConsoleCipherFormConfigService,
    },
    AdminConsoleCipherFormConfigService,
    RoutedVaultFilterService,
    RoutedVaultFilterBridgeService,
  ],
  imports: [HeaderModule, KeykeeperItemTileComponent, SharedModule],
})
export class KeykeeperOrgNotUsedReportComponent
  extends BaseNotUsedReportComponent
  implements OnInit
{
  private readonly apiService = inject(ApiService);
  private readonly organizationUserApiService = inject(OrganizationUserApiService);
  private readonly accessReviewService = inject(KeykeeperAccessReviewService);
  /** The organization's items, shared folders, and who reaches them, from the last load. */
  private access: LoadedAccess | null = null;

  constructor(
    cipherService: CipherService,
    organizationService: OrganizationService,
    dialogService: DialogService,
    accountService: AccountService,
    passwordRepromptService: PasswordRepromptService,
    i18nService: I18nService,
    syncService: SyncService,
    cipherFormConfigService: CipherFormConfigService,
    adminConsoleCipherFormConfigService: AdminConsoleCipherFormConfigService,
    logService: LogService,
    private readonly route: ActivatedRoute,
  ) {
    super(
      cipherService,
      organizationService,
      dialogService,
      accountService,
      passwordRepromptService,
      i18nService,
      syncService,
      cipherFormConfigService,
      adminConsoleCipherFormConfigService,
      logService,
    );
  }

  async ngOnInit() {
    this.isAdminConsoleActive = true;
    this.route.parent?.parent?.params
      .pipe(
        tap(async (params) => {
          try {
            const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
            this.organization = await firstValueFrom(
              this.organizationService.organizations$(userId).pipe(getById(params.organizationId)),
            );
            await super.ngOnInit();
          } catch (e) {
            this.logService.error(
              `[KeykeeperNotUsedReport] Failed to load for organization "${params.organizationId}"`,
              e,
            );
          }
        }),
        takeUntil(this.destroyed$),
      )
      .subscribe();
  }

  /** The organization's items, as the admin console lists them, with who reaches each. */
  protected async getAllCiphers(): Promise<CipherView[]> {
    if (this.organization == null) {
      this.access = null;
      return [];
    }
    this.access = await this.accessReviewService.load(this.organization);
    return [...this.access.items.values()];
  }

  async setCiphers() {
    const organization = this.organization;
    if (organization == null) {
      this.filterCiphersByOrg([]);
      return;
    }
    const ciphers = await this.getAllCiphers();
    const [answer, members] = await Promise.all([
      this.apiService.send(
        "GET",
        `/keykeeper/organizations/${encodeURIComponent(organization.id)}/last-used`,
        null,
        true,
        true,
      ) as Promise<OrgLastUsedAnswer | null>,
      this.organizationUserApiService.getAllMiniUserDetails(organization.id),
    ]);
    const today = dayOf(new Date());
    const result = orgNotUsedIn6Months(ciphers, answer, today);
    this.note = orgNotUsedNote(result, this.t, this.locale);
    this.cantTell = result.state !== "ready";
    const found = result.state === "ready" ? result.items.map(({ item }) => item) : [];
    this.lastUsed = new Map(
      found.map((item): [string, string] => [
        item.id,
        lastUsedByAnyoneWords(answer, item.id, members?.data ?? [], today, this.t, this.locale) ??
          "",
      ]),
    );
    this.folders = new Map<string, string>();
    this.reach = new Map<string, string>();
    for (const item of found) {
      const places = notUsedPlaces(
        item.collectionIds,
        this.access?.review ?? { folders: [] },
        this.t,
        this.locale,
      );
      this.folders.set(item.id, places.folders);
      this.reach.set(item.id, places.reach);
    }
    this.filterCiphersByOrg(found);
  }
}
