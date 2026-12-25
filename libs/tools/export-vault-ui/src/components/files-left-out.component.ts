import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { toObservable, toSignal } from "@angular/core/rxjs-interop";
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  filter,
  from,
  map,
  Observable,
  of,
  startWith,
  switchMap,
} from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import {
  exportsWholeOrganization,
  gridOf,
} from "@bitwarden/common/admin-console/keykeeper/folder-permissions";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { getById } from "@bitwarden/common/platform/misc/rxjs-operators";
import { OrganizationId, UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { attachedFiles, itemsNotInCsv } from "@bitwarden/common/vault/keykeeper/attached-files";
import { Cipher } from "@bitwarden/common/vault/models/domain/cipher";
import {
  RestrictedCipherType,
  RestrictedItemTypesService,
} from "@bitwarden/common/vault/services/restricted-item-types.service";
import { CalloutModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

/** What counting needs of an item, as synced or as the server answers it. */
interface Item {
  type: CipherType;
  organizationId?: string | null;
  attachments?: readonly unknown[] | null;
  deletedDate?: string | null;
}

/** How many files, and how many items a .csv has no place for, or null when they couldn't be counted. */
type LeftOut = { files: number; notInCsv: number } | null;

/**
 * Keykeeper: says on the Export page what the export leaves out, and how many
 * there are (DESIGN.md, "Attached files and exports"). First the files
 * attached to items: a person's own vault has a format that takes them along,
 * an organization's has none. Then, for .csv, the items that aren't logins or
 * secure notes.
 */
@Component({
  selector: "tools-files-left-out",
  template: `
    @if (filesMessage(); as message) {
      <bit-callout type="warning" [title]="null">
        <span data-testid="files-left-out">{{ message.key | i18n: message.count }}</span>
      </bit-callout>
    }
    @if (csvMessage(); as message) {
      <bit-callout type="warning" [title]="null">
        <span data-testid="items-left-out">{{ message.key | i18n: message.count }}</span>
      </bit-callout>
    }
  `,
  imports: [CalloutModule, I18nPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilesLeftOutComponent {
  private readonly accountService = inject(AccountService);
  private readonly apiService = inject(ApiService);
  private readonly cipherService = inject(CipherService);
  private readonly collectionService = inject(CollectionService);
  private readonly logService = inject(LogService);
  private readonly organizationService = inject(OrganizationService);
  private readonly restrictedItemTypesService = inject(RestrictedItemTypesService);

  /** The organization exported from; without one, it's the person's own vault. */
  readonly organizationId = input<OrganizationId>();
  /** The organization's own Export page, which exports all of it for those who may. */
  readonly fromAdminConsole = input(false);
  /** The file format chosen. */
  readonly format = input<string>();

  /** Undefined until they're counted, when nothing is said yet. */
  private readonly leftOut = toSignal(
    combineLatest([
      this.accountService.activeAccount$.pipe(
        getOptionalUserId,
        filter((userId) => userId != null),
      ),
      toObservable(this.organizationId),
      toObservable(this.fromAdminConsole),
    ]).pipe(
      switchMap(([userId, organizationId, fromAdminConsole]) =>
        combineLatest([
          this.items$(userId, organizationId, fromAdminConsole),
          this.restrictedItemTypesService.restricted$,
        ]).pipe(
          map(([items, restricted]) => this.leftOutOf(items, restricted)),
          catchError((e: unknown) => {
            this.logService.error("What the export leaves out couldn't be counted", e);
            return of(null);
          }),
          startWith(undefined),
        ),
      ),
    ),
  );

  protected readonly filesMessage = computed(() =>
    this.format() === "zip"
      ? undefined
      : this.message(
          this.organizationId() == null ? "keykeeperFilesNotInFormat" : "keykeeperFilesNotIn",
          "files",
        ),
  );

  protected readonly csvMessage = computed(() =>
    this.format() === "csv" ? this.message("keykeeperItemsNotInCsv", "notInCsv") : undefined,
  );

  private message(key: string, what: "files" | "notInCsv") {
    const leftOut = this.leftOut();
    if (leftOut === undefined) {
      return undefined;
    }
    if (leftOut === null) {
      return { key: `${key}Unknown`, count: "" };
    }
    const count = leftOut[what];
    return count === 0 ? undefined : { key: count === 1 ? `${key}One` : key, count: String(count) };
  }

  /** What an export of these items leaves out. It has none of a type someone may not see. */
  private leftOutOf(items: Item[], restricted: RestrictedCipherType[]): LeftOut {
    const exported = items.filter((item) => !this.isRestricted(item, restricted));
    return { files: attachedFiles(exported), notInCsv: itemsNotInCsv(exported) };
  }

  private isRestricted(item: Item, restricted: RestrictedCipherType[]): boolean {
    // The type and the organization are all it reads.
    const cipher = new Cipher();
    cipher.type = item.type;
    cipher.organizationId = item.organizationId ?? undefined;
    return this.restrictedItemTypesService.isCipherRestricted(cipher, restricted);
  }

  /** The items the export is made from, those in the trash among them. */
  private items$(
    userId: UserId,
    organizationId: OrganizationId | undefined,
    fromAdminConsole: boolean,
  ): Observable<Item[]> {
    if (organizationId == null) {
      return this.cipherService
        .ciphers$(userId)
        .pipe(map((ciphers) => Object.values(ciphers).filter((c) => c.organizationId == null)));
    }
    if (!fromAdminConsole) {
      return this.inTheirFolders$(userId, organizationId);
    }
    // The same two exports as ExportComponent.onlyFoldersTheyCanExport.
    return this.organizationService.organizations$(userId).pipe(
      getById(organizationId),
      map((organization) => exportsWholeOrganization(organization)),
      distinctUntilChanged(),
      switchMap((whole) =>
        whole
          ? from(this.apiService.getCiphersOrganization(organizationId)).pipe(
              map((items) => items.data),
            )
          : this.inTheirFolders$(userId, organizationId),
      ),
    );
  }

  /** In the shared folders the person can export, from their own synced items. */
  private inTheirFolders$(userId: UserId, organizationId: OrganizationId): Observable<Item[]> {
    return combineLatest([
      this.cipherService.ciphers$(userId),
      this.collectionService.encryptedCollections$(userId),
    ]).pipe(
      map(([ciphers, collections]) => {
        const exported = new Set<string>(
          (collections ?? [])
            .filter((c) => c.organizationId === organizationId && gridOf(c).export)
            .map((c) => c.id),
        );
        return Object.values(ciphers).filter(
          (c) =>
            c.organizationId === organizationId &&
            (c.collectionIds ?? []).some((id) => exported.has(id)),
        );
      }),
    );
  }
}
