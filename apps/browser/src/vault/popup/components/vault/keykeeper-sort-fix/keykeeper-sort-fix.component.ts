// Keykeeper: for 7 days after an import, its person can move a login the
// import sorted to their other account, from the extension's item view while
// both accounts are signed in and the other is unlocked (DESIGN.md, "Work and
// personal", "Fixing a sort"). Moving one out of Work goes through the work
// account's server, which logs it in the organization's event log and deletes
// the item for good; the copy is saved in the personal account first, and
// deleted again if the server refuses. Moving one into Work saves it in the
// person's own folder and deletes the personal one for good.

import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from "@angular/core";
import { Router } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { CollectionService } from "@bitwarden/admin-console/common";
import { JslibModule } from "@bitwarden/angular/jslib.module";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import {
  markSorted,
  mayMoveSorted,
  moveToPersonalOnServer,
  sortedAtOf,
} from "@bitwarden/common/vault/keykeeper/sorted-items";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { DialogService, LinkModule, ToastService, TypographyModule } from "@bitwarden/components";

/** The move offered for the item shown, to the person's other account. */
type SortFix = { to: "work" | "personal"; other: WorkPersonalAccount; sortedAt: Date };

@Component({
  selector: "vault-keykeeper-sort-fix",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [JslibModule, LinkModule, TypographyModule],
  template: `
    @if (fix(); as f) {
      <button
        type="button"
        bitLink
        bitTypography="body2"
        class="tw-mt-2 tw-block"
        data-testid="keykeeper-sort-fix"
        [disabled]="moving()"
        (click)="move()"
      >
        {{ (f.to === "work" ? "keykeeperMoveToWork" : "keykeeperMoveToPersonal") | i18n }}
      </button>
    }
  `,
})
export class KeykeeperSortFixComponent {
  readonly cipher = input.required<CipherView>();

  protected readonly fix = signal<SortFix | null>(null);
  protected readonly moving = signal(false);

  private readonly accountService = inject(AccountService);
  private readonly cipherService = inject(CipherService);
  private readonly apiService = inject(ApiService);
  private readonly organizationService = inject(OrganizationService);
  private readonly dialogService = inject(DialogService);
  private readonly toastService = inject(ToastService);
  private readonly i18nService = inject(I18nService);
  private readonly router = inject(Router);
  /** The person's accounts side by side; none where the page has no way to tell (a test's page). */
  private readonly accounts: KeykeeperWorkPersonalAccounts | null = this.accountsHere();

  constructor() {
    effect(() => {
      const cipher = this.cipher();
      void this.load(cipher);
    });
  }

  private accountsHere(): KeykeeperWorkPersonalAccounts | null {
    const authService = inject(AuthService, { optional: true });
    const policyService = inject(PolicyService, { optional: true });
    const collectionService = inject(CollectionService, { optional: true });
    if (authService == null || policyService == null || collectionService == null) {
      return null;
    }
    return new KeykeeperWorkPersonalAccounts(
      this.accountService,
      authService,
      policyService,
      this.organizationService,
      this.cipherService,
      collectionService,
      this.apiService,
    );
  }

  /** Offers the move for this item, or nothing (DESIGN.md, "Fixing a sort", "Which logins"). */
  async load(cipher: CipherView): Promise<void> {
    this.fix.set(null);
    try {
      if (this.accounts == null || !cipher?.id || cipher.isDeleted) {
        return;
      }
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const sortedAt = await sortedAtOf(this.cipherService, userId, cipher.id);
      if (sortedAt == null || !mayMoveSorted(sortedAt, new Date())) {
        return;
      }
      const all = await this.accounts.accounts();
      const active = all.find((a) => a.userId === userId);
      if (active == null) {
        return;
      }
      const to = active.kind === "work" ? "personal" : "work";
      // Out of Work only from the organization; into Work only from Personal.
      if ((to === "personal") !== (cipher.organizationId != null)) {
        return;
      }
      const other = all.find((a) => a.userId !== userId && a.kind === to && a.unlocked);
      if (other != null) {
        this.fix.set({ to, other, sortedAt });
      }
    } catch {
      // Nothing offered; the item shows as always.
    }
  }

  protected async move(): Promise<void> {
    const fix = this.fix();
    const cipher = this.cipher();
    if (fix == null || this.accounts == null || this.moving()) {
      return;
    }
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const workId = fix.to === "work" ? fix.other.userId : userId;
    const organization = await this.workOrganizationName(workId, cipher);
    const confirmed = await this.dialogService.openSimpleDialog({
      title:
        fix.to === "work" ? { key: "keykeeperMoveToWork" } : { key: "keykeeperMoveToPersonal" },
      content:
        fix.to === "work"
          ? { key: "keykeeperMoveToWorkConfirm", placeholders: [cipher.name, organization] }
          : { key: "keykeeperMoveToPersonalConfirm", placeholders: [cipher.name, organization] },
      acceptButtonText: { key: "keykeeperMove" },
      cancelButtonText: { key: "cancel" },
      type: "warning",
    });
    if (!confirmed) {
      return;
    }
    this.moving.set(true);
    try {
      await this.moveTo(fix, cipher, userId);
      this.toastService.showToast({
        variant: "success",
        message: this.i18nService.t(
          fix.to === "work" ? "keykeeperMovedToWork" : "keykeeperMovedToPersonal",
        ),
      });
      await this.router.navigate(["/tabs/vault"]);
    } catch (e) {
      this.toastService.showToast({ variant: "error", message: plainErrorMessage(e) });
    } finally {
      this.moving.set(false);
    }
  }

  /**
   * The move itself, in its order: the copy saved in the other account and
   * marked with the import's date first, then the item taken out of the account
   * it was in. Out of Work, a refusal deletes the copy again.
   */
  async moveTo(fix: SortFix, cipher: CipherView, userId: UserId): Promise<void> {
    if (this.accounts == null) {
      return;
    }
    const [copyId] = await this.accounts.saveInAccount(fix.other.userId, [copyOf(cipher)]);
    await markSorted(this.apiService, fix.other.userId, [copyId], fix.sortedAt);
    if (fix.to === "personal") {
      try {
        await moveToPersonalOnServer(this.apiService, userId, cipher.id);
      } catch (e) {
        await this.apiService.send("DELETE", `/ciphers/${copyId}`, null, fix.other.userId, false);
        await this.cipherService.delete(copyId, fix.other.userId);
        throw e;
      }
      await this.cipherService.delete(cipher.id, userId);
    } else {
      await this.cipherService.deleteWithServer(cipher.id, userId);
    }
  }

  /** The name of the work account's organization, for the question. */
  private async workOrganizationName(workId: UserId, cipher: CipherView): Promise<string> {
    const organizations = await firstValueFrom(this.organizationService.organizations$(workId));
    const own = await this.accounts?.ownFolder(workId);
    const id = cipher.organizationId ?? own?.organizationId;
    return organizations.find((o) => o.id === id)?.name ?? organizations[0]?.name ?? "";
  }
}

/** A new item with this one's contents, for the other account: no id, owner, folders, key, or files. */
export function copyOf(cipher: CipherView): CipherView {
  const copy = Object.assign(new CipherView(), cipher);
  copy.id = "";
  copy.organizationId = undefined;
  copy.collectionIds = [];
  copy.folderId = undefined;
  copy.key = undefined;
  copy.attachments = [];
  copy.localData = undefined;
  copy.keykeeperSortedAt = undefined;
  return copy;
}
