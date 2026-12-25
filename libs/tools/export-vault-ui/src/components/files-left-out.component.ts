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
import { attachedFiles } from "@bitwarden/common/vault/keykeeper/attached-files";
import { CalloutModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

/** The files an export leaves out: how many, or null when they couldn't be counted. */
type LeftOut = number | null;

/**
 * Keykeeper: says on the Export page that the files attached to items aren't
 * in the export, and how many there are (DESIGN.md, "Attached files and
 * exports"). A person's own vault has a format that takes them along; an
 * organization's has none.
 */
@Component({
  selector: "tools-files-left-out",
  template: `
    @if (message(); as message) {
      <bit-callout type="warning" [title]="null">
        <span data-testid="files-left-out">{{ message.key | i18n: message.files }}</span>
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
        this.count$(userId, organizationId, fromAdminConsole).pipe(
          catchError((e: unknown) => {
            this.logService.error("The attached files couldn't be counted", e);
            return of(null);
          }),
          startWith(undefined),
        ),
      ),
    ),
  );

  protected readonly message = computed(() => {
    const files = this.leftOut();
    if (files === undefined || files === 0 || this.format() === "zip") {
      return undefined;
    }
    const key = this.organizationId() == null ? "keykeeperFilesNotInFormat" : "keykeeperFilesNotIn";
    if (files === null) {
      return { key: `${key}Unknown`, files: "" };
    }
    return { key: files === 1 ? `${key}One` : key, files: String(files) };
  });

  private count$(
    userId: UserId,
    organizationId: OrganizationId | undefined,
    fromAdminConsole: boolean,
  ): Observable<LeftOut> {
    if (organizationId == null) {
      return this.cipherService
        .ciphers$(userId)
        .pipe(
          map((ciphers) =>
            attachedFiles(Object.values(ciphers).filter((c) => c.organizationId == null)),
          ),
        );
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
              map((items) => attachedFiles(items.data)),
            )
          : this.inTheirFolders$(userId, organizationId),
      ),
    );
  }

  /** In the shared folders the person can export, from their own synced items. */
  private inTheirFolders$(userId: UserId, organizationId: OrganizationId): Observable<LeftOut> {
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
        return attachedFiles(
          Object.values(ciphers).filter(
            (c) =>
              c.organizationId === organizationId &&
              (c.collectionIds ?? []).some((id) => exported.has(id)),
          ),
        );
      }),
    );
  }
}
