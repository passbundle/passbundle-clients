// Keykeeper: one plain sentence saying a work account's contents are the
// company's (DESIGN.md, "Work and personal", "Saying plainly what's the
// company's"), for organizations with "Remove individual vault" on. Said where
// people join, once after the first unlock after joining (per account and
// organization, on each device), and at the top of the person's own folder.
// Only words: nothing is asked or changed.

import { firstValueFrom } from "rxjs";

import { AccountService } from "../../auth/abstractions/account.service";
import { getOptionalUserId } from "../../auth/services/account.service";
import { KEYKEEPER_WORK_NOTICE_DISK, StateProvider, UserKeyDefinition } from "../../platform/state";
import { UserId } from "../../types/guid";
import { OrganizationService } from "../abstractions/organization/organization.service.abstraction";
import { PolicyService } from "../abstractions/policy/policy.service.abstraction";
import { PolicyType } from "../enums";
import { CollectionTypes } from "../models/collections/collection";
import { Organization } from "../models/domain/organization";

/** The sentence, for an organization of its own or an MSP's client. */
export function workAccountSentence(organizationName: string, mspName?: string | null): string {
  const organization = organizationName.trim() || "your organization";
  const msp = mspName?.trim();
  if (msp) {
    return `Admins at ${organization} and staff at ${msp} can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which neither can ever see.`;
  }
  return `Admins at ${organization} can see everything in this work account, your own folder included. Keep personal passwords in a personal account, which ${organization} can never see.`;
}

/** The organizations whose sentence someone has seen after unlocking, on this device. */
export const WORK_ACCOUNT_NOTICE_SEEN = new UserKeyDefinition<string[]>(
  KEYKEEPER_WORK_NOTICE_DISK,
  "seen",
  {
    deserializer: (value) =>
      Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [],
    // Kept after signing out: it's said once on each device.
    clearOn: [],
  },
);

/** A folder, as far as the line on it needs. */
export type FolderForLine = {
  organizationId: string;
  type?: number;
  defaultUserCollectionEmail?: string | null;
} | null;

export type WorkAccountNotice = { organizationId: string; sentence: string };

export class KeykeeperWorkAccountNotice {
  constructor(
    private readonly accountService: AccountService,
    private readonly organizationService: OrganizationService,
    private readonly policyService: PolicyService,
    private readonly stateProvider: StateProvider,
  ) {}

  /**
   * The sentence to show once after unlocking: the first organization with
   * "Remove individual vault" on that this person hasn't seen it for on this
   * device. Null when there's none, or nobody's signed in.
   */
  async next(): Promise<WorkAccountNotice | null> {
    const userId = await this.userId();
    if (userId == null) {
      return null;
    }
    const seen = new Set(
      (await firstValueFrom(this.stateProvider.getUser(userId, WORK_ACCOUNT_NOTICE_SEEN).state$)) ??
        [],
    );
    const organization = (await this.workOrganizations(userId)).find((o) => !seen.has(o.id));
    return organization == null
      ? null
      : {
          organizationId: organization.id,
          sentence: workAccountSentence(organization.name, organization.keykeeperMspName),
        };
  }

  /** "OK": never again for this organization on this device. */
  async ok(organizationId: string): Promise<void> {
    const userId = await this.userId();
    if (userId == null) {
      return;
    }
    await this.stateProvider.getUser(userId, WORK_ACCOUNT_NOTICE_SEEN).update((seen) => {
      const kept = (seen ?? []).filter((id) => id !== organizationId);
      kept.push(organizationId);
      return kept;
    });
  }

  /**
   * The line at the top of the person's own folder ("My items"): a default user
   * collection the server sends without its member's email, which it does only
   * to the member, in an organization with "Remove individual vault" on.
   */
  async ownFolderSentence(folder: FolderForLine | undefined): Promise<string | null> {
    if (
      folder == null ||
      folder.type !== CollectionTypes.DefaultUserCollection ||
      folder.defaultUserCollectionEmail
    ) {
      return null;
    }
    const userId = await this.userId();
    if (userId == null) {
      return null;
    }
    const organization = (await this.workOrganizations(userId)).find(
      (o) => o.id === folder.organizationId,
    );
    return organization == null
      ? null
      : workAccountSentence(organization.name, organization.keykeeperMspName);
  }

  private async userId(): Promise<UserId | null> {
    return (
      (await firstValueFrom(this.accountService.activeAccount$.pipe(getOptionalUserId))) ?? null
    );
  }

  /** The person's organizations that have "Remove individual vault" on, whoever it binds. */
  private async workOrganizations(userId: UserId): Promise<Organization[]> {
    const [organizations, policies] = await Promise.all([
      firstValueFrom(this.organizationService.organizations$(userId)),
      firstValueFrom(this.policyService.policies$(userId)),
    ]);
    const on = new Set(
      (policies ?? [])
        .filter((p) => p.type === PolicyType.OrganizationDataOwnership && p.enabled)
        .map((p) => p.organizationId as string),
    );
    return (organizations ?? []).filter((o) => on.has(o.id));
  }
}
