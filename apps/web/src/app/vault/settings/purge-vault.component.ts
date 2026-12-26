// FIXME: Update this file to be type safe and remove this and next line
// @ts-strict-ignore
import { Component, computed, inject, Inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { FormControl, FormGroup } from "@angular/forms";
import { Router } from "@angular/router";
import { catchError, filter, from, map, of, switchMap } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { UserVerificationService } from "@bitwarden/common/auth/abstractions/user-verification/user-verification.service.abstraction";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import { Verification } from "@bitwarden/common/auth/types/verification";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { attachedFiles } from "@bitwarden/common/vault/keykeeper/attached-files";
import {
  DIALOG_DATA,
  DialogConfig,
  DialogRef,
  DialogService,
  ToastService,
} from "@bitwarden/components";

import { UserVerificationModule } from "../../auth/shared/components/user-verification";
import { SharedModule } from "../../shared";

export interface PurgeVaultDialogData {
  organizationId: string;
}

// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  templateUrl: "purge-vault.component.html",
  imports: [SharedModule, UserVerificationModule],
})
export class PurgeVaultComponent {
  organizationId: string = null;

  formGroup = new FormGroup({
    masterPassword: new FormControl<Verification>(null),
  });

  private readonly ofOrganization =
    inject<PurgeVaultDialogData | null>(DIALOG_DATA, { optional: true })?.organizationId || null;
  private readonly cipherService = inject(CipherService);
  private readonly api = inject(ApiService);
  /**
   * Keykeeper: how many files are attached to the items that go, or null when
   * they couldn't be counted (DESIGN.md, "Attached files and exports").
   */
  private readonly attachedFiles = toSignal(
    inject(AccountService).activeAccount$.pipe(
      getOptionalUserId,
      filter((userId) => userId != null),
      switchMap((userId) =>
        this.ofOrganization != null
          ? from(this.api.getCiphersOrganization(this.ofOrganization)).pipe(
              map((items) => attachedFiles(items.data)),
            )
          : this.cipherService
              .ciphers$(userId)
              .pipe(
                map((ciphers) =>
                  attachedFiles(Object.values(ciphers).filter((c) => c.organizationId == null)),
                ),
              ),
      ),
      catchError(() => of(null)),
    ),
  );
  protected readonly filesLost = computed(() => {
    const files = this.attachedFiles();
    if (files === undefined || files === 0) {
      return undefined;
    }
    const organizations = this.ofOrganization != null;
    if (files === null) {
      return {
        key: organizations
          ? "keykeeperFilesLostWithOrganizationUnknown"
          : "keykeeperFilesLostWithAccountUnknown",
        files: "",
      };
    }
    const key = organizations ? "keykeeperFilesLostWithItems" : "keykeeperFilesLostWithAccount";
    return { key: files === 1 ? `${key}One` : key, files: String(files) };
  });

  constructor(
    @Inject(DIALOG_DATA) protected data: PurgeVaultDialogData,
    private dialogRef: DialogRef,
    private apiService: ApiService,
    private i18nService: I18nService,
    private platformUtilsService: PlatformUtilsService,
    private userVerificationService: UserVerificationService,
    private router: Router,
    private syncService: SyncService,
    private toastService: ToastService,
  ) {
    this.organizationId = data && data.organizationId ? data.organizationId : null;
  }

  submit = async () => {
    const response = this.userVerificationService
      .buildRequest(this.formGroup.value.masterPassword)
      .then((request) => this.apiService.postPurgeCiphers(request, this.organizationId));
    await response;
    this.toastService.showToast({
      variant: "success",
      title: null,
      message: this.i18nService.t("vaultPurged"),
    });
    await this.syncService.fullSync(true);
    if (this.organizationId != null) {
      await this.router.navigate(["organizations", this.organizationId, "vault"]);
    } else {
      await this.router.navigate(["vault"]);
    }
    await this.dialogRef.close();
  };

  static open(dialogService: DialogService, config?: DialogConfig<PurgeVaultDialogData>) {
    return dialogService.open(PurgeVaultComponent, config);
  }
}
