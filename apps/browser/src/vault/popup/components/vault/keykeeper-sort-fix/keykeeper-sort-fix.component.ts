// Keykeeper: for 7 days after an import, its person can move a login the
// import sorted to their other account, from the extension's item view while
// both accounts are signed in and the other is unlocked (DESIGN.md, "Work and
// personal", "Fixing a sort"). The account it's in is the judge: its server
// says first whether it may go, at the revision this has, and nothing is
// written anywhere when it says no. Then the copy, with everything the login
// has, is saved in the other account, then that server takes the login out
// into its trash after checking everything again, and only then is the copy
// marked. If that's refused, the copy is deleted again; when there's no clear
// answer, the server is asked whether it went, and the copy is deleted only
// once it says it didn't, else both stay. A login that can't move whole, or
// whose password the organization hides, says why instead.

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
import { CipherType } from "@bitwarden/common/vault/enums";
import {
  markSorted,
  mayMoveSorted,
  moveCheck,
  opensWhole,
  sortedAtOf,
  takeOut,
} from "@bitwarden/common/vault/keykeeper/sorted-items";
import {
  KeykeeperWorkPersonalAccounts,
  WorkPersonalAccount,
} from "@bitwarden/common/vault/keykeeper/work-personal-accounts";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { DialogService, LinkModule, ToastService, TypographyModule } from "@bitwarden/components";
import { PasswordRepromptService } from "@bitwarden/vault";

/** The move offered for the item shown, to the person's other account. */
type SortFix = { to: "work" | "personal"; other: WorkPersonalAccount; sortedAt: Date };

/** Why a login can't move, in place of the move: its message's key. */
type WhyNot =
  "keykeeperMoveNotAllowed" | "keykeeperMoveHasAttachments" | "keykeeperMoveNotAllOpens";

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
    } @else if (whyNot(); as why) {
      <p
        bitTypography="body2"
        class="tw-mt-2 tw-mb-0 tw-text-muted"
        data-testid="keykeeper-sort-fix-why-not"
      >
        {{ why | i18n }}
      </p>
    }
  `,
})
export class KeykeeperSortFixComponent {
  readonly cipher = input.required<CipherView>();

  protected readonly fix = signal<SortFix | null>(null);
  protected readonly whyNot = signal<WhyNot | null>(null);
  protected readonly moving = signal(false);

  private readonly accountService = inject(AccountService);
  private readonly cipherService = inject(CipherService);
  private readonly apiService = inject(ApiService);
  private readonly organizationService = inject(OrganizationService);
  private readonly dialogService = inject(DialogService);
  private readonly toastService = inject(ToastService);
  private readonly i18nService = inject(I18nService);
  private readonly router = inject(Router);
  private readonly passwordRepromptService = inject(PasswordRepromptService);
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
    this.whyNot.set(null);
    try {
      if (
        this.accounts == null ||
        !cipher?.id ||
        cipher.isDeleted ||
        cipher.type !== CipherType.Login
      ) {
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
      // Out of Work only from the person's own folder, and no other: one
      // another folder's people reach isn't theirs to take out.
      if (to === "personal") {
        const own = await this.accounts.ownFolder(userId);
        const folders = cipher.collectionIds ?? [];
        if (own == null || folders.length !== 1 || folders[0] !== own.collectionId) {
          return;
        }
      }
      const other = all.find((a) => a.userId !== userId && a.kind === to && a.unlocked);
      if (other == null) {
        return;
      }
      const why = await this.whyNotOf(cipher, userId);
      if (why != null) {
        this.whyNot.set(why);
      } else {
        this.fix.set({ to, other, sortedAt });
      }
    } catch {
      // Nothing offered; the item shows as always.
    }
  }

  /** Why the login can't leave its account, or null when it can, with everything it has. */
  private async whyNotOf(cipher: CipherView, userId: UserId): Promise<WhyNot | null> {
    if (this.accounts == null || !(await this.accounts.mayTakeOut(userId, cipher))) {
      return "keykeeperMoveNotAllowed";
    }
    if (cipher.hasAttachments) {
      return "keykeeperMoveHasAttachments";
    }
    return (await opensWhole(this.cipherService, userId, cipher))
      ? null
      : "keykeeperMoveNotAllOpens";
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
    // One that asks for the master password again does before it's copied.
    if (!confirmed || !(await this.passwordRepromptService.passwordRepromptCheck(cipher))) {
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
   * The move itself, in its order: the login as it's stored now, the server's word that it may go
   * at that revision, its copy saved in the other account, the login taken out of its own account
   * by that account's server, then the copy marked with the import's date.
   */
  async moveTo(fix: SortFix, cipher: CipherView, userId: UserId): Promise<void> {
    if (this.accounts == null) {
      return;
    }
    // Asked again now: a sync since may have changed it.
    const why = await this.whyNotOf(cipher, userId);
    if (why != null) {
      throw new Error(this.i18nService.t(why));
    }
    // As it's stored now: unchanged since this opened, and without files.
    const stored = await this.cipherService.get(cipher.id, userId);
    if (
      stored == null ||
      stored.revisionDate?.getTime() !== cipher.revisionDate?.getTime() ||
      (stored.attachments?.length ?? 0) > 0
    ) {
      throw new Error(this.i18nService.t("keykeeperMoveChanged"));
    }
    const revision = stored.revisionDate.toISOString();
    // Its server's word first: a no throws, with nothing written anywhere.
    if (await moveCheck(this.apiService, userId, cipher.id, revision)) {
      throw new Error(this.i18nService.t("keykeeperMoveUnclear"));
    }
    const current = await this.cipherService.decrypt(stored, userId);
    const [copyId] = await this.accounts.saveInAccount(fix.other.userId, [copyOf(current)]);
    const deleteCopy = async () => {
      await this.apiService.send("DELETE", `/ciphers/${copyId}`, null, fix.other.userId, false);
      await this.cipherService.delete(copyId, fix.other.userId);
    };
    try {
      await takeOut(this.apiService, userId, cipher.id, fix.to === "work", revision);
    } catch (e) {
      // Refused: it didn't go, so the copy goes again.
      if (refused(e)) {
        await deleteCopy();
        throw e;
      }
      // No clear answer: its server says whether it went. When it can't,
      // both stay.
      let went: boolean;
      try {
        went = await moveCheck(this.apiService, userId, cipher.id, revision);
      } catch (asked) {
        if (!refused(asked)) {
          throw new Error(this.i18nService.t("keykeeperMoveUnclear"));
        }
        went = false;
      }
      if (!went) {
        await deleteCopy();
        throw e;
      }
    }
    try {
      await markSorted(this.apiService, fix.other.userId, [copyId], fix.sortedAt);
    } catch {
      // Only moving it back later isn't offered; the move is done.
    }
    await this.cipherService.delete(cipher.id, userId);
  }

  /** The name of the work account's organization, for the question. */
  private async workOrganizationName(workId: UserId, cipher: CipherView): Promise<string> {
    const organizations = await firstValueFrom(this.organizationService.organizations$(workId));
    const own = await this.accounts?.ownFolder(workId);
    const id = cipher.organizationId ?? own?.organizationId;
    return organizations.find((o) => o.id === id)?.name ?? organizations[0]?.name ?? "";
  }
}

/**
 * Whether the server answered with a refusal, in its words, rather than failing, not answering, or
 * not finding the item: only a 400 says it didn't move.
 */
function refused(e: unknown): boolean {
  return (e as { statusCode?: number })?.statusCode === 400;
}

/**
 * A new item with everything this one has, for the other account: its passkeys, earlier
 * passwords, fields, how its websites match, whether it asks for the master password, whether
 * it's a favorite or archived. Not its id, owner, folders, or key, which are its account's, or
 * its files: one with files isn't moved.
 */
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
