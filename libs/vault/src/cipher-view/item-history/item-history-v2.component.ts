// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { CommonModule } from "@angular/common";
import { Component, inject, Input, OnChanges, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { RouterModule } from "@angular/router";
import { firstValueFrom, of, switchMap } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { OrganizationUserApiService } from "@bitwarden/admin-console/common";
import { JslibModule } from "@bitwarden/angular/jslib.module";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { UserId } from "@bitwarden/common/types/guid";
import { ViewPasswordHistoryService } from "@bitwarden/common/vault/abstractions/view-password-history.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { maySeeSecrets } from "@bitwarden/common/vault/keykeeper/hidden-secrets";
import {
  dayOf,
  lastUsedByAnyoneWords,
  lastUsedWords,
  OrgLastUsedAnswer,
} from "@bitwarden/common/vault/keykeeper/last-used";
import { keykeeperLastUsed$ } from "@bitwarden/common/vault/keykeeper/last-used-state";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import {
  ButtonModule,
  CardComponent,
  CardContentComponent,
  LinkModule,
  SectionComponent,
  SectionHeaderComponent,
  SegmentedCardComponent,
  TypographyModule,
} from "@bitwarden/components";

import { VERSION_TIME_FORMAT } from "../../keykeeper/item-versions";

// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "app-item-history-v2",
  templateUrl: "item-history-v2.component.html",
  imports: [
    CommonModule,
    JslibModule,
    RouterModule,
    CardComponent,
    CardContentComponent,
    SectionComponent,
    SectionHeaderComponent,
    SegmentedCardComponent,
    TypographyModule,
    ButtonModule,
    LinkModule,
  ],
})
export class ItemHistoryV2Component implements OnChanges {
  /** Keykeeper: times as history shows them, "Oct 27, 2026, 1:15 AM". */
  protected readonly timeFormat = VERSION_TIME_FORMAT;

  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() cipher: CipherView;

  /**
   * Keykeeper: shown in an organization's admin console, where its owners and
   * admins also see "Last used by anyone", from its event log.
   */
  // FIXME(https://bitwarden.atlassian.net/browse/CL-903): Migrate to Signals
  // eslint-disable-next-line @angular-eslint/prefer-signals
  @Input() keykeeperAdminConsole = false;

  // Keykeeper: a login's "Last used" (DESIGN.md, "When a login was last used").
  // Optional, so a view anywhere without them still draws.
  private readonly keykeeperI18n = inject(I18nService, { optional: true });
  private readonly keykeeperAccounts = inject(AccountService, { optional: true });
  private readonly keykeeperState = inject(StateProvider, { optional: true });
  private readonly keykeeperApi = inject(ApiService, { optional: true });
  private readonly keykeeperMembers = inject(OrganizationUserApiService, { optional: true });
  private readonly keykeeperOrganizations = inject(OrganizationService, { optional: true });

  /** The account's last-used days on this device. */
  private readonly keykeeperDays = toSignal(
    (this.keykeeperAccounts?.activeAccount$ ?? of(null)).pipe(
      switchMap((account) => keykeeperLastUsed$(this.keykeeperState, account?.id)),
    ),
    { initialValue: null },
  );

  /** "Last used by anyone", once the organization's event log answered. */
  protected readonly keykeeperByAnyone = signal<string | null>(null);

  protected readonly vfo1Foundation = toSignal(
    this.configService.getFeatureFlag$(FeatureFlag.VFO1Foundation),
    { initialValue: false },
  );

  constructor(
    private viewPasswordHistoryService: ViewPasswordHistoryService,
    private configService: ConfigService,
  ) {}

  get isLogin() {
    return this.cipher.type === CipherType.Login;
  }

  ngOnChanges() {
    void this.keykeeperLoadByAnyone();
  }

  private keykeeperT = (key: string, ...values: string[]) =>
    this.keykeeperI18n?.t(key, values[0], values[1], values[2]) ?? key;

  /** Keykeeper: the login's "Last used", in words: "Today", "3 days ago", "March 2026", or "Not used yet". */
  protected get keykeeperLastUsed(): string | null {
    if (this.keykeeperState == null || !this.cipher?.id || !this.isLogin) {
      return null;
    }
    return lastUsedWords(
      this.keykeeperDays()?.items[this.cipher.id],
      dayOf(new Date()),
      this.keykeeperT,
      this.keykeeperI18n?.translationLocale,
    );
  }

  /**
   * Keykeeper: for an organization's login in its admin console, to its owners
   * and admins, the latest use anyone reported, from the organization's event
   * log, and who. The server answers nobody else.
   */
  private async keykeeperLoadByAnyone() {
    const cipher = this.cipher;
    this.keykeeperByAnyone.set(null);
    const orgId = cipher?.organizationId;
    if (
      !this.keykeeperAdminConsole ||
      orgId == null ||
      cipher.type !== CipherType.Login ||
      this.keykeeperApi == null ||
      this.keykeeperMembers == null ||
      this.keykeeperOrganizations == null ||
      this.keykeeperAccounts == null
    ) {
      return;
    }
    try {
      const account = await firstValueFrom(this.keykeeperAccounts.activeAccount$);
      if (account == null) {
        return;
      }
      const organizations = await firstValueFrom(
        this.keykeeperOrganizations.organizations$(account.id as UserId),
      );
      if (!organizations?.find((o) => o.id === orgId)?.isAdmin) {
        return;
      }
      const [answer, members] = await Promise.all([
        this.keykeeperApi.send(
          "GET",
          `/keykeeper/organizations/${encodeURIComponent(orgId)}/last-used`,
          null,
          true,
          true,
        ) as Promise<OrgLastUsedAnswer | null>,
        this.keykeeperMembers.getAllMiniUserDetails(orgId),
      ]);
      if (this.cipher !== cipher) {
        return;
      }
      this.keykeeperByAnyone.set(
        lastUsedByAnyoneWords(
          answer,
          cipher.id,
          members?.data ?? [],
          dayOf(new Date()),
          this.keykeeperT,
          this.keykeeperI18n?.translationLocale,
        ),
      );
    } catch {
      // An older server, or the log couldn't be read: the line stays out.
    }
  }

  protected get historyRows(): { labelKey: string; date: Date | null | undefined }[] {
    const rows: { labelKey: string; date: Date | null | undefined }[] = [
      { labelKey: "lastEdited", date: this.cipher.revisionDate },
      { labelKey: "dateCreated", date: this.cipher.creationDate },
    ];
    if (this.cipher.passwordRevisionDisplayDate) {
      rows.push({ labelKey: "datePasswordUpdated", date: this.cipher.passwordRevisionDisplayDate });
    }
    return rows;
  }

  /**
   * Keykeeper: the item's earlier passwords, for someone who can see its
   * passwords (DESIGN.md, "Folders and permissions").
   */
  get showPasswordHistory(): boolean {
    return this.cipher.hasPasswordHistory && maySeeSecrets(this.cipher);
  }

  /**
   * View the password history for the cipher.
   */
  async viewPasswordHistory() {
    await this.viewPasswordHistoryService.viewPasswordHistory(this.cipher);
  }
}
