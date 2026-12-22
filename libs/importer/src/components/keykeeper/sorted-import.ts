// Keykeeper: saving an import that sorts each login first (DESIGN.md, "Work
// and personal", "Imports sort before saving"): whether it sorts at all (a
// work account that "Remove individual vault" binds), where its work logins
// go (the person's own folder), whether a personal account is signed in and
// unlocked on this device to take the personal ones, and saving each part
// with its own account's keys and session. What goes where is
// work-personal-import.ts; the screens are browser-import.component.ts, the
// import page (import.component.ts), and the review dialog.

import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { CollectionService } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "@bitwarden/common/admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import { CollectionView } from "@bitwarden/common/admin-console/models/collections";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { StrengthScorer } from "@bitwarden/common/dirt/keykeeper/password-health";
import { SyncService } from "@bitwarden/common/platform/sync";
import { PasswordStrengthServiceAbstraction } from "@bitwarden/common/tools/password-strength";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { markSorted } from "@bitwarden/common/vault/keykeeper/sorted-items";
import { PersonalSide, WorkSide } from "@bitwarden/common/vault/keykeeper/work-or-personal";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { ImportResult } from "../../models/import-result";
import { ImportServiceAbstraction } from "../../services";
import { guardReservedFields } from "../../services/keykeeper/reserved-fields";

/** Where a sorted import puts things, for the work account signed in here. */
export type SortTarget = {
  userId: UserId;
  organization: { id: string; name: string };
  /** The person's own folder there; none until an owner's or admin's app makes it. */
  ownFolder: CollectionView | null;
  work: WorkSide;
  /** A personal account signed in on this device, unlocked or not. */
  personalAccount: WorkPersonalAccount | null;
  /** What it tells the classifier, only while it's unlocked. */
  personal: PersonalSide | null;
};

/** What was saved, by id, in each account. */
export type SortedSave = { workIds: string[]; personalIds: string[] };

@Injectable()
export class KeykeeperSortedImport {
  /** Provided where the apps have several accounts' services (the web vault and the extension). */
  private readonly accounts = inject(KeykeeperWorkPersonalAccounts, { optional: true });
  private readonly passwordStrength = inject(PasswordStrengthServiceAbstraction, {
    optional: true,
  });

  constructor(
    private readonly accountService: AccountService,
    private readonly policyService: PolicyService,
    private readonly organizationService: OrganizationService,
    private readonly collectionService: CollectionService,
    private readonly cipherService: CipherService,
    private readonly importService: ImportServiceAbstraction,
    private readonly syncService: SyncService,
    private readonly apiService: ApiService,
  ) {}

  /**
   * Where this import sorts to, or null when it doesn't sort: the active
   * account isn't one "Remove individual vault" binds (it imports into
   * Personal as before), or this app can't tell the accounts apart.
   */
  async target(): Promise<SortTarget | null> {
    if (this.accounts == null) {
      return null;
    }
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const binds = await firstValueFrom(
      this.policyService.policyAppliesToUser$(PolicyType.OrganizationDataOwnership, userId),
    );
    if (!binds) {
      return null;
    }
    const [own, organizations] = await Promise.all([
      this.accounts.ownFolder(userId),
      firstValueFrom(this.organizationService.organizations$(userId)),
    ]);
    const organization =
      organizations.find((o) => o.id === own?.organizationId) ??
      organizations.find((o) => o.enabled) ??
      organizations[0];
    if (organization == null) {
      return null;
    }
    let ownFolder: CollectionView | null = null;
    if (own != null) {
      const collections = await firstValueFrom(
        this.collectionService.decryptedCollections$(userId),
      );
      ownFolder = collections.find((c) => c.id === own.collectionId) ?? null;
    }
    const accounts = await this.accounts.accounts();
    const personalAccount =
      accounts.find((a) => a.kind === "personal" && a.userId !== userId) ?? null;
    const personal =
      personalAccount?.unlocked === true
        ? await this.accounts.personalSide(personalAccount.userId)
        : null;
    return {
      userId,
      organization: { id: organization.id, name: organization.name },
      ownFolder,
      work: await this.accounts.workSide(userId),
      personalAccount,
      personal,
    };
  }

  /**
   * The personal account's items as its server has them now, to compare a browser's logins with.
   * Throws when they can't be read: comparing with none would bring in a login twice.
   */
  async personalItems(target: SortTarget): Promise<CipherView[]> {
    if (target.personalAccount == null || target.personal == null || this.accounts == null) {
      return [];
    }
    return this.accounts.freshItems(target.personalAccount.userId);
  }

  /** The work account's items as its server has them now, as `personalItems`. */
  async workItems(target: SortTarget): Promise<CipherView[]> {
    if (this.accounts == null) {
      return this.cipherService.getAllDecrypted(target.userId);
    }
    return this.accounts.freshItems(target.userId);
  }

  /** Scores a password as Health does, where this app can. */
  scorer(): StrengthScorer | null {
    const strength = this.passwordStrength;
    if (strength == null) {
      return null;
    }
    return (password, hints) =>
      strength.getPasswordStrength(password, undefined, hints ?? undefined)?.score ?? null;
  }

  /**
   * Saves each part with its own account: the work part into the person's
   * own folder with the work account's session, the personal part into the
   * personal account with its keys and session (never through the work
   * account's server). Then marks what each got as sorted, for "Fixing a
   * sort". The work part goes first; if it fails, nothing personal is saved.
   */
  async save(target: SortTarget, work: ImportResult, personal: CipherView[]): Promise<SortedSave> {
    const saved: SortedSave = { workIds: [], personalIds: [] };
    const ownFolder = target.ownFolder;
    if (work.ciphers.length > 0) {
      if (ownFolder == null) {
        throw new Error("Your own folder isn't ready yet.");
      }
      const before = new Set(
        (await this.cipherService.getAllDecrypted(target.userId)).map((c) => c.id),
      );
      await this.importService.importImportResult(work, target.organization.id, ownFolder);
      // The import answers with nothing, so what it made is what's new in
      // the person's own folder after a sync.
      await this.syncService.fullSync(true);
      saved.workIds = (await this.cipherService.getAllDecrypted(target.userId))
        .filter(
          (c) =>
            c.id != null && !before.has(c.id) && (c.collectionIds ?? []).includes(ownFolder.id),
        )
        .map((c) => c.id);
    }
    if (personal.length > 0 && target.personalAccount?.unlocked === true && this.accounts != null) {
      // The work part's import guards our own fields (import.service.ts);
      // the personal part is saved item by item, so it's guarded here: no
      // import plants a fill rule or a template's marker.
      const guarded = new ImportResult();
      guarded.ciphers = personal;
      guardReservedFields(guarded, "other");
      try {
        saved.personalIds = await this.accounts.saveInAccount(
          target.personalAccount.userId,
          personal,
        );
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        throw new Error(
          `Your work logins were imported, but your personal ones couldn't be saved in ${target.personalAccount.email}: ${reason}`,
        );
      }
    }
    await this.mark(target.userId, saved.workIds);
    if (target.personalAccount != null) {
      await this.mark(target.personalAccount.userId, saved.personalIds);
    }
    return saved;
  }

  /** Marks what an import sorted, on that account's own server; a server without it is no failure. */
  private async mark(userId: UserId, ids: string[]) {
    if (ids.length === 0) {
      return;
    }
    try {
      await markSorted(this.apiService, userId, ids);
    } catch {
      // Moving it later is a convenience; the import itself is done.
    }
  }
}
