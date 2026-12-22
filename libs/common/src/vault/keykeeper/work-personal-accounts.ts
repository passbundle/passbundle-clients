// Keykeeper: a work account and a personal account signed in side by side in
// the browser extension (DESIGN.md, "Work and personal"). Which signed-in
// account is which, what each tells the classifier (work-or-personal.ts), the
// person's own folder in their organization, and saving new logins into an
// account that isn't the one shown, with that account's own keys and session.
// Everything here stays on the device: nothing about one account is sent to
// another's server.

import { Observable, firstValueFrom } from "rxjs";

import { ApiService } from "../../abstractions/api.service";
import { OrganizationService } from "../../admin-console/abstractions/organization/organization.service.abstraction";
import { PolicyService } from "../../admin-console/abstractions/policy/policy.service.abstraction";
import { PolicyType } from "../../admin-console/enums";
import { itemGrid } from "../../admin-console/keykeeper/folder-permissions";
import { Collection, CollectionTypes } from "../../admin-console/models/collections/collection";
import { AccountService } from "../../auth/abstractions/account.service";
import { AuthService } from "../../auth/abstractions/auth.service";
import { AuthenticationStatus } from "../../auth/enums/authentication-status";
import { ListResponse } from "../../models/response/list.response";
import { CollectionId, OrganizationId, UserId } from "../../types/guid";
import { CipherService } from "../abstractions/cipher.service";
import { CipherType } from "../enums";
import { CipherData } from "../models/data/cipher.data";
import { Cipher } from "../models/domain/cipher";
import { CipherCreateRequest } from "../models/request/cipher-create.request";
import { CipherRequest } from "../models/request/cipher.request";
import { CipherResponse } from "../models/response/cipher.response";
import { CipherView } from "../models/view/cipher.view";

import { PersonalSide, WorkSide } from "./work-or-personal";

/** A signed-in account on this device, as work or personal. */
export type WorkPersonalAccount = {
  userId: UserId;
  email: string;
  /** Work: one of its organizations has "Remove individual vault" on. Any other account is personal. */
  kind: "work" | "personal";
  unlocked: boolean;
};

/** A member's own folder in their organization. */
export type OwnFolder = { organizationId: OrganizationId; collectionId: CollectionId };

/** Where each account's shared folders come from (the admin console's CollectionService). */
export type AccountCollections = {
  encryptedCollections$(userId: UserId): Observable<Collection[] | null>;
};

export class KeykeeperWorkPersonalAccounts {
  constructor(
    private readonly accountService: AccountService,
    private readonly authService: AuthService,
    private readonly policyService: PolicyService,
    private readonly organizationService: OrganizationService,
    private readonly cipherService: CipherService,
    private readonly collections: AccountCollections,
    private readonly apiService: ApiService,
  ) {}

  /** Every account signed in on this device, locked or not, each as work or personal. */
  async accounts(): Promise<WorkPersonalAccount[]> {
    const [accounts, statuses] = await Promise.all([
      firstValueFrom(this.accountService.accounts$),
      firstValueFrom(this.authService.authStatuses$),
    ]);
    const result: WorkPersonalAccount[] = [];
    for (const [id, info] of Object.entries(accounts ?? {})) {
      const userId = id as UserId;
      const status = statuses?.[userId] ?? AuthenticationStatus.LoggedOut;
      if (status === AuthenticationStatus.LoggedOut) {
        continue;
      }
      const policies = (await firstValueFrom(this.policyService.policies$(userId))) ?? [];
      const work = policies.some(
        (p) => p.type === PolicyType.OrganizationDataOwnership && p.enabled,
      );
      result.push({
        userId,
        email: info?.email ?? "",
        kind: work ? "work" : "personal",
        unlocked: status === AuthenticationStatus.Unlocked,
      });
    }
    return result;
  }

  /**
   * What this account tells the classifier as the work account: its
   * organizations' email domains and work sites, its email, and, while it's
   * unlocked, its logins' usernames and the websites of the logins in its
   * organizations' shared folders. The person's own folder isn't the
   * organization's word on a site: what an import sorted there, wrongly
   * perhaps, would make every login for that site Work.
   */
  async workSide(userId: UserId): Promise<WorkSide> {
    const [organizations, email, logins, collections] = await Promise.all([
      firstValueFrom(this.organizationService.organizations$(userId)),
      this.emailOf(userId),
      this.loginsOf(userId),
      firstValueFrom(this.collections.encryptedCollections$(userId)),
    ]);
    const own = new Set((collections ?? []).filter(isOwnFolder).map((c) => c.id as string));
    const shared = (c: CipherView) =>
      c.organizationId != null &&
      ((c.collectionIds ?? []).length === 0 || c.collectionIds.some((id) => !own.has(id)));
    return {
      orgDomains: (organizations ?? []).flatMap((o) => o.keykeeperEmailDomains ?? []),
      workSites: (organizations ?? []).flatMap((o) => o.keykeeperWorkSites ?? []),
      sharedWebsites: logins
        .filter(shared)
        .flatMap((c) => (c.login?.uris ?? []).map((u) => u.uri ?? ""))
        .filter((u) => u !== ""),
      email,
      usernames: usernamesOf(logins),
    };
  }

  /** What this account tells the classifier as the personal account, on this device only. */
  async personalSide(userId: UserId): Promise<PersonalSide> {
    const [email, logins] = await Promise.all([this.emailOf(userId), this.loginsOf(userId)]);
    return { email, usernames: usernamesOf(logins) };
  }

  /**
   * The account's own folder in the organization whose "Remove individual
   * vault" binds it: upstream's default user collection that the server sends
   * without its member's email, which it does only to the member. Null where
   * the policy doesn't bind the account or no folder was made yet.
   */
  async ownFolder(userId: UserId): Promise<OwnFolder | null> {
    const binding = (
      (await firstValueFrom(
        this.policyService.policiesByType$(PolicyType.OrganizationDataOwnership, userId),
      )) ?? []
    ).map((p) => p.organizationId);
    if (binding.length === 0) {
      return null;
    }
    const collections =
      (await firstValueFrom(this.collections.encryptedCollections$(userId))) ?? [];
    for (const organizationId of binding) {
      const own = collections.find((c) => c.organizationId === organizationId && isOwnFolder(c));
      if (own != null) {
        return { organizationId, collectionId: own.id };
      }
    }
    return null;
  }

  /**
   * Whether the person may take this item out of its account: its password
   * isn't hidden from them, and a shared folder it's in lets them see
   * passwords, share, and delete. Their own items, always.
   */
  async mayTakeOut(userId: UserId, cipher: CipherView): Promise<boolean> {
    const folders = (await firstValueFrom(this.collections.encryptedCollections$(userId))) ?? [];
    const grid = itemGrid(cipher, folders);
    return cipher.viewPassword !== false && grid.seePasswords && grid.share && grid.delete;
  }

  /**
   * Saves new items into this account, which needn't be the one shown, with
   * its own keys and its own session: into its own folder where "Remove
   * individual vault" binds it, otherwise into Personal. Answers the new
   * items' ids, in order. Throws while that account is locked, or where the
   * policy binds it and it has no folder of its own yet.
   */
  async saveInAccount(userId: UserId, ciphers: CipherView[]): Promise<string[]> {
    const status = await firstValueFrom(this.authService.authStatusFor$(userId));
    if (status !== AuthenticationStatus.Unlocked) {
      throw new Error("Unlock that account first, then try again.");
    }
    const bound = await firstValueFrom(
      this.policyService.policyAppliesToUser$(PolicyType.OrganizationDataOwnership, userId),
    );
    const own = bound ? await this.ownFolder(userId) : null;
    if (bound && own == null) {
      throw new Error(
        "Your folder in your organization isn't ready yet. It's made the next time an owner or admin has PassBundle open. Try again later.",
      );
    }
    const ids: string[] = [];
    for (const view of ciphers) {
      if (own != null && view.organizationId == null) {
        view.organizationId = own.organizationId;
        view.collectionIds = [own.collectionId];
        view.folderId = undefined;
      }
      const context = await this.cipherService.encrypt(view, userId);
      const collectionIds = context.cipher.collectionIds ?? [];
      const answer =
        collectionIds.length > 0
          ? await this.apiService.send(
              "POST",
              "/ciphers/create",
              new CipherCreateRequest(context),
              userId,
              true,
            )
          : await this.apiService.send(
              "POST",
              "/ciphers",
              new CipherRequest(context),
              userId,
              true,
            );
      const response = new CipherResponse(answer);
      await this.cipherService.upsert(new CipherData(response, collectionIds), userId);
      ids.push(response.id);
    }
    return ids;
  }

  /**
   * The account's items as its server has them now, opened with its keys, out of the trash: what
   * an import compares with, so a login saved on another device since isn't brought in twice.
   * Throws when they can't be read, rather than answering none.
   */
  async freshItems(userId: UserId): Promise<CipherView[]> {
    const answer = await this.apiService.send("GET", "/ciphers", null, userId, true);
    const listed = new ListResponse(answer, CipherResponse).data ?? [];
    const opened = await Promise.all(
      listed.map((r) => this.cipherService.decrypt(new Cipher(new CipherData(r)), userId)),
    );
    return opened.filter((c) => !c.isDeleted);
  }

  private async emailOf(userId: UserId): Promise<string> {
    const accounts = await firstValueFrom(this.accountService.accounts$);
    return accounts?.[userId]?.email ?? "";
  }

  /** The account's logins, out of the trash, while it's unlocked; none while it's locked. */
  private async loginsOf(userId: UserId): Promise<CipherView[]> {
    const status = await firstValueFrom(this.authService.authStatusFor$(userId));
    if (status !== AuthenticationStatus.Unlocked) {
      return [];
    }
    const all = await this.cipherService.getAllDecrypted(userId);
    return (all ?? []).filter((c) => c.type === CipherType.Login && !c.isDeleted);
  }
}

/**
 * Whether a shared folder is the account's own in its organization: a default
 * user collection the server sends without its member's email.
 */
export function isOwnFolder(folder: {
  type: number;
  defaultUserCollectionEmail?: string | null;
}): boolean {
  return (
    folder.type === CollectionTypes.DefaultUserCollection && !folder.defaultUserCollectionEmail
  );
}

function usernamesOf(logins: CipherView[]): string[] {
  return logins.map((c) => c.login?.username ?? "").filter((u) => u.trim() !== "");
}
