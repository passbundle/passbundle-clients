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
  lastUseByAnyoneWords,
  LastUsedMember,
  notUsedHeading,
  notUsedNotYet,
  OrgLastUsedAnswer,
  orgNotUsedNote,
  orgNotUsedWithin,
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
 * Keykeeper: an organization's "Not used in the last 30, 90 or 180 days", in
 * its admin console's Reports, for its owners and admins (DESIGN.md, "When a
 * login was last used"): its logins nobody has used within the span by its
 * event log, each with its shared folders and who can reach it, as
 * candidates to remove or change. While the log starts more recently than
 * the span, it's everything nobody has used since the log starts. With no
 * event log, or nothing in it, it says so and lists nothing.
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
  /** The organization's items, its event log's answer, and its members, from the last load. */
  private orgItems: CipherView[] = [];
  private orgAnswer: OrgLastUsedAnswer | null = null;
  private orgMembers: LastUsedMember[] = [];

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
      this.orgItems = [];
      this.orgAnswer = null;
      this.orgMembers = [];
      this.showSpan();
      return;
    }
    const [items, answer, members] = await Promise.all([
      this.getAllCiphers(),
      this.apiService.send(
        "GET",
        `/keykeeper/organizations/${encodeURIComponent(organization.id)}/last-used`,
        null,
        true,
        true,
      ) as Promise<OrgLastUsedAnswer | null>,
      this.organizationUserApiService.getAllMiniUserDetails(organization.id),
    ]);
    this.orgItems = items;
    this.orgAnswer = answer;
    this.orgMembers = members?.data ?? [];
    this.showSpan();
  }

  /** The list for the span picked, from the organization's event log. */
  protected showSpan() {
    const today = dayOf(new Date());
    const result = orgNotUsedWithin(this.orgItems, this.orgAnswer, today, this.span);
    this.heading =
      result.state === "ready" ? notUsedHeading(result.window, this.t, this.locale) : null;
    this.note = orgNotUsedNote(result, this.t, this.locale);
    // No log, an empty one, or counting's first week: no list, and no "Good news".
    this.cantTell = result.state !== "ready" || notUsedNotYet(result.window);
    const listed = result.state === "ready" ? result.items : [];
    const found = listed.map(({ item }) => item);
    // Each row's use as the list found it: the log is read once, not once a row.
    this.lastUsed = new Map(
      listed.map(({ item, use }): [string, string] => [
        item.id,
        lastUseByAnyoneWords(this.orgAnswer, use, this.orgMembers, today, this.t, this.locale) ??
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
