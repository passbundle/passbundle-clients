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
  LastUsedDocument,
  lastUsedWords,
  NOT_USED_DEFAULT_SPAN,
  NOT_USED_SPANS,
  notUsedHeading,
  notUsedNote,
  notUsedNotYet,
  NotUsedSpan,
  notUsedWithin,
} from "@bitwarden/common/vault/keykeeper/last-used";
import { keykeeperLastUsed$ } from "@bitwarden/common/vault/keykeeper/last-used-state";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { DialogService } from "@bitwarden/components";
import { LogService } from "@bitwarden/logging";
import { CipherFormConfigService, PasswordRepromptService } from "@bitwarden/vault";

import { AdminConsoleCipherFormConfigService } from "../../../vault/org-vault/services/admin-console-cipher-form-config.service";

import { CipherReportComponent } from "./cipher-report.component";

/**
 * Keykeeper: Health's "Not used in the last 30, 90 or 180 days" for the
 * person (DESIGN.md, "When a login was last used"): their logins not filled,
 * nor their password or code copied, nor their website opened, within the
 * span picked (90 days each time it opens), from the account's own last-used
 * days, never used first. While counting started more recently than that,
 * it's everything not used since counting started, and the heading says so.
 */
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "app-keykeeper-not-used-report",
  templateUrl: "keykeeper-not-used-report.component.html",
  standalone: false,
})
export class KeykeeperNotUsedReportComponent extends CipherReportComponent implements OnInit {
  protected readonly stateProvider = inject(StateProvider);

  /** The spans to pick from, and the one picked: 90 days each time the report opens. */
  protected readonly spans = NOT_USED_SPANS;
  protected span: NotUsedSpan = NOT_USED_DEFAULT_SPAN;
  /** "Not used in the last 90 days", or "Not used since <day> (N days)"; null with no list. */
  protected heading: string | null = null;
  /** Why there's no list, or (an organization's) that its log is kept for fewer days; null otherwise. */
  protected note: string | null = null;
  /** With no list, the report says why instead of "Good news". */
  protected cantTell = false;
  /** Each listed login's "Last used" (or "Last used by anyone"), by item id. */
  protected lastUsed = new Map<string, string>();
  /** An organization's report: each login's shared folders, and who can reach it. */
  protected folders = new Map<string, string>();
  protected reach = new Map<string, string>();
  /** The person's logins and last-used days, as the report last loaded them. */
  private loaded: CipherView[] = [];
  private days: LastUsedDocument | null = null;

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
    this.days = await firstValueFrom(keykeeperLastUsed$(this.stateProvider, userId));
    this.loaded = await this.getAllCiphers();
    this.showSpan();
  }

  /** Lists the logins for another span, without loading anything again. */
  protected chooseSpan(span: NotUsedSpan | null | undefined) {
    if (span == null || span === this.span) {
      return;
    }
    this.span = span;
    this.showSpan();
  }

  /** The list for the span picked. */
  protected showSpan() {
    const today = dayOf(new Date());
    const result = notUsedWithin(this.loaded, this.days, today, this.span);
    this.heading =
      result.window == null ? null : notUsedHeading(result.window, this.t, this.locale);
    this.note = notUsedNote(result, this.t, this.locale);
    // Nothing counted yet, or counting's first week: no list, and no "Good news".
    this.cantTell = notUsedNotYet(result.window);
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
