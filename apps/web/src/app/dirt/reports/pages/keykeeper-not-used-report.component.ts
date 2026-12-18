import { Component, inject, OnInit } from "@angular/core";
import { firstValueFrom } from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";
import {
  dayOf,
  lastUsedWords,
  notUsedIn6Months,
  notUsedNote,
} from "@bitwarden/common/vault/keykeeper/last-used";
import { keykeeperLastUsed$ } from "@bitwarden/common/vault/keykeeper/last-used-state";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { DialogService } from "@bitwarden/components";
import { LogService } from "@bitwarden/logging";
import { CipherFormConfigService, PasswordRepromptService } from "@bitwarden/vault";

import { AdminConsoleCipherFormConfigService } from "../../../vault/org-vault/services/admin-console-cipher-form-config.service";

import { CipherReportComponent } from "./cipher-report.component";

/**
 * Keykeeper: Health's "Not used in 6 months" for the person (DESIGN.md, "Not
 * used in 6 months", "When a login was last used"): their logins not filled,
 * nor their password or code copied, nor their website opened, in 6 months,
 * from the account's own last-used days, never used first. Until it has
 * counted for 6 months it says so, and lists only what was last used before.
 */
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "app-keykeeper-not-used-report",
  templateUrl: "keykeeper-not-used-report.component.html",
  standalone: false,
})
export class KeykeeperNotUsedReportComponent extends CipherReportComponent implements OnInit {
  protected readonly stateProvider = inject(StateProvider);

  /** Why the list may leave some out, or that it can't tell; null when it can. */
  protected note: string | null = null;
  /** An organization's report that can't tell lists nothing, and says why instead of "Good news". */
  protected cantTell = false;
  /** Each listed login's "Last used" (or "Last used by anyone"), by item id. */
  protected lastUsed = new Map<string, string>();
  /** An organization's report: each login's shared folders, and who can reach it. */
  protected folders = new Map<string, string>();
  protected reach = new Map<string, string>();

  constructor(
    protected cipherService: CipherService,
    protected organizationService: OrganizationService,
    dialogService: DialogService,
    accountService: AccountService,
    passwordRepromptService: PasswordRepromptService,
    i18nService: I18nService,
    syncService: SyncService,
    cipherFormConfigService: CipherFormConfigService,
    adminConsoleCipherFormConfigService: AdminConsoleCipherFormConfigService,
    protected logService: LogService,
  ) {
    super(
      cipherService,
      dialogService,
      passwordRepromptService,
      organizationService,
      accountService,
      i18nService,
      syncService,
      cipherFormConfigService,
      adminConsoleCipherFormConfigService,
      logService,
    );
  }

  async ngOnInit() {
    await super.load();
  }

  protected readonly t = (key: string, ...values: string[]) =>
    this.i18nService.t(key, values[0], values[1], values[2]);

  protected get locale(): string | undefined {
    return this.i18nService.translationLocale;
  }

  async setCiphers() {
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const days = await firstValueFrom(keykeeperLastUsed$(this.stateProvider, userId));
    const today = dayOf(new Date());
    const result = notUsedIn6Months(await this.getAllCiphers(), days, today);
    this.note = notUsedNote(result, this.t, this.locale);
    this.lastUsed = new Map(
      result.items.map(({ item, day }): [string, string] => [
        item.id,
        lastUsedWords(day, today, this.t, this.locale),
      ]),
    );
    this.filterCiphersByOrg(result.items.map(({ item }) => item));
  }

  /** Where the login is: an organization's name, or the person's own. */
  protected where(cipher: CipherView): string {
    if (cipher.organizationId == null) {
      return this.i18nService.t("keykeeperNotUsedPersonal");
    }
    return this.organizations.find((o) => o.id === cipher.organizationId)?.name ?? "";
  }
}
