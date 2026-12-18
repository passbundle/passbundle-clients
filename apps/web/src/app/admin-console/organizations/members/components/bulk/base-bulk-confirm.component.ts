import { computed, Directive, inject, OnInit, signal } from "@angular/core";

import {
  OrganizationUserBulkPublicKeyResponse,
  OrganizationUserBulkResponse,
} from "@bitwarden/admin-console/common";
import { ProviderUserBulkPublicKeyResponse } from "@bitwarden/common/admin-console/models/response/provider/provider-user-bulk-public-key.response";
import { ProviderUserBulkResponse } from "@bitwarden/common/admin-console/models/response/provider/provider-user-bulk.response";
import { ListResponse } from "@bitwarden/common/models/response/list.response";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  hybridFingerprintPhrase,
  hybridPublicKeyFromBase64,
  KeyService,
  wrapOrganizationKey,
} from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import {
  EncryptService,
  LegacyCompatKeyService,
  SymmetricCryptoKey,
} from "@bitwarden/legacy-crypto";

import { BulkUserDetails } from "./bulk-status.component";

@Directive()
export abstract class BaseBulkConfirmComponent implements OnInit {
  protected keyService = inject(KeyService);
  protected legacyCompatKeyService = inject(LegacyCompatKeyService);
  protected encryptService = inject(EncryptService);
  protected i18nService = inject(I18nService);

  protected readonly users = signal<BulkUserDetails[]>([]);
  protected readonly excludedUsers = computed(() =>
    this.users().filter((user) => !this.isAccepted(user)),
  );
  protected readonly filteredUsers = computed(() =>
    this.users().filter((user) => this.isAccepted(user)),
  );

  // Keykeeper: each member's account id and quantum-safe public key (base64),
  // which the organization's key is wrapped to.
  protected readonly publicKeys = signal(new Map<string, { userId: string; publicKey: string }>());
  protected readonly fingerprints = signal(new Map<string, string>());

  protected readonly statuses = signal(new Map<string, string>());
  protected readonly done = signal(false);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | undefined>(undefined);

  async ngOnInit() {
    if (this.filteredUsers().length <= 0) {
      this.done.set(true);
      this.loading.set(false);
      return;
    }
    try {
      const publicKeysResponse = await this.getPublicKeys();

      const newPublicKeys = new Map<string, { userId: string; publicKey: string }>();
      const newFingerprints = new Map<string, string>();
      for (const entry of publicKeysResponse.data) {
        // Keykeeper: the 8-word phrase of their quantum-safe key, which is what
        // the organization's key is wrapped to (DESIGN.md, "Quantum-safe
        // encryption"); someone without one is left waiting.
        const hybridKey = (entry as OrganizationUserBulkPublicKeyResponse).keykeeperKemPublicKey;
        if (hybridKey == null || hybridKey === "") {
          continue;
        }
        const fingerprint = await hybridFingerprintPhrase(
          entry.userId,
          hybridPublicKeyFromBase64(hybridKey),
        );
        newPublicKeys.set(entry.id, { userId: entry.userId, publicKey: hybridKey });
        newFingerprints.set(entry.id, fingerprint.join("-"));
      }
      this.publicKeys.set(newPublicKeys);
      this.fingerprints.set(newFingerprints);
    } catch (e) {
      this.error.set((e as any)?.message ?? String(e));
    } finally {
      this.loading.set(false);
    }
  }

  submit = async () => {
    this.loading.set(true);
    try {
      const key = await this.getCryptoKey();
      const userIdsWithKeys: { id: string; key: string }[] = [];

      for (const user of this.filteredUsers()) {
        const member = this.publicKeys().get(user.id);
        if (member == null) {
          continue;
        }

        // Keykeeper: a quantum-safe wrap, bound to the organization and the member.
        userIdsWithKeys.push({
          id: user.id,
          key: await wrapOrganizationKey(key, this.keykeeperOrganizationId(), {
            userId: member.userId,
            keykeeperKemPublicKey: member.publicKey,
          }),
        });
      }

      const userBulkResponse = await this.postConfirmRequest(userIdsWithKeys);

      const newStatuses = new Map<string, string>();
      userBulkResponse.data.forEach((entry) => {
        const error = entry.error !== "" ? entry.error : this.i18nService.t("bulkConfirmMessage");
        newStatuses.set(entry.id, error);
      });
      this.statuses.set(newStatuses);

      this.done.set(true);
    } catch (e) {
      this.error.set((e as any)?.message ?? String(e));
    } finally {
      this.loading.set(false);
    }
  };

  /**
   * Keykeeper: the organization whose key is being given, which every wrap
   * names. Only organizations' members are confirmed in bulk here.
   */
  protected keykeeperOrganizationId(): string {
    throw new Error("Only an organization's members can be confirmed here.");
  }

  protected abstract getCryptoKey(): Promise<SymmetricCryptoKey>;
  protected abstract getPublicKeys(): Promise<
    ListResponse<OrganizationUserBulkPublicKeyResponse | ProviderUserBulkPublicKeyResponse>
  >;
  protected abstract isAccepted(user: BulkUserDetails): boolean;
  protected abstract postConfirmRequest(
    userIdsWithKeys: { id: string; key: string }[],
  ): Promise<ListResponse<OrganizationUserBulkResponse | ProviderUserBulkResponse>>;
}
