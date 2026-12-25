// Keykeeper: the MSP API (/api/keykeeper/msp on the server). Creating a client
// organization makes its keys in the browser the same way upstream's "New
// organization" does, and confirming members uses upstream's confirm request,
// so the server never sees a key it could decrypt with. Changes to staff, how
// people join, and install commands carry this browser's seals and join
// secrets (KeykeeperJoinSealer), so other apps can let people in on their own
// without trusting the server. Seals go only to clients whose client seal
// checks out, never to whatever else the server calls a client. See
// DESIGN.md, "Joins a hacked server can't forge".

import { Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  AddStaffResult,
  ChangeVerification,
  ClientEnrollment,
  ClientMsp,
  ClientMspPolicies,
  ClientPreset,
  DefaultPolicyResult,
  InvitationInfo,
  Joining,
  joiningSealedAt,
  KeykeeperJoinSeals,
  KeykeeperMspRequests,
  LinkPreview,
  LinkResult,
  MspDetails,
  MspLinkCode,
  OrganizationPreset,
  MspJoining,
  MspPolicies,
  MspRemoval,
  MspTwoStep,
  OrgAdminTwoStep,
  OrgExtensionInventorySetting,
  OrgMemberHealthSetting,
  OrgPasswordChange,
  OrgBrowserAutofill,
  MspRole,
  MspSiteFixes,
  MspStaffMember,
  MspSummary,
  OrgJoining,
  ProvisioningView,
  SiteFixView,
  SsoSettings,
  SsoView,
  TechnicianAccess,
  UnacceptedRole,
  verificationFields,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { UserId } from "@bitwarden/common/types/guid";
import { OrgKey } from "@bitwarden/common/types/key";
import { KeyService, newOrganizationKeys } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService, LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { KeykeeperJoinSealer, ReportedJoining } from "../joining/join-sealer.service";

import { ClientMspEvent, MspEvent } from "./msp-activity";
import { readMspList } from "./msp-setup";
import { StaffKey, staffPhrases } from "./staff-fingerprint";
import { reachesEveryClient } from "./technician-access";

/** Email domains as the server keeps them, so a seal covers exactly those. */
export function normalizeDomains(entries: string[]): string[] {
  const domains: string[] = [];
  for (const entry of entries) {
    const domain = entry.trim().replace(/^@+/, "").replace(/\.+$/, "").toLowerCase();
    if (domain !== "" && !domains.includes(domain)) {
      domains.push(domain);
    }
  }
  return domains;
}

/** A staff member's row in the console: who the admin acted on. */
export type StaffRow = { userId: string; email: string };

/** Said when the server's answer for a staff member names another email than the console showed. */
export const STAFF_EMAIL_CHANGED = (email: string) =>
  `The server now gives ${email}'s account another email address, so nothing was changed. Reload the page and check who's on your staff.`;

/**
 * Said when this browser doesn't have an organization's key: its person
 * isn't confirmed there yet (or this browser hasn't synced since). Confirming
 * happens on its own in an owner's or admin's unlocked web vault or extension
 * (DESIGN.md, "Joining"), so that's what to wait for.
 */
export const NO_ORG_KEY_YET =
  "This browser doesn't have the organization's key yet: an owner or admin still has to confirm you there. That happens on its own once one of them has the web vault or the extension open and unlocked. Then reload this page.";

/** The same for an MSP's client, where another of the MSP's admins confirms too. */
export const NO_CLIENT_KEY_YET =
  "This browser doesn't have the client's key yet: you still have to be confirmed there. That happens on its own once one of its admins, or another admin of your MSP, has the web vault or the extension open and unlocked. Then reload this page.";

/**
 * The same for a client that joined with a code: nobody on the MSP's side
 * had its key, so its own owner confirms the MSP's first people by hand
 * (DESIGN.md, "An organization that already uses PassBundle").
 */
export const NO_JOINED_CLIENT_KEY_YET = (name: string) =>
  `This browser doesn't have ${name}'s key yet: its owner confirms you first, on its Members page, after comparing your fingerprint phrase with the one in your Settings, My account. Then reload this page.`;

/** Said when the server names a client this browser can't check is one. */
export const UNTRUSTED_CLIENT =
  "This browser can't check that this organization is your client. An MSP admin can confirm it under Clients.";

/** What the server reports about an organization's joining, as the sealer reads it. */
function reported(joining: OrgJoining): ReportedJoining {
  return {
    autoConfirm: joining.autoConfirm,
    domains: joining.domains ?? [],
    seal: joining.seal ?? null,
  };
}

export type {
  MspRole,
  ClientPreset,
  OrganizationPreset,
  MspSummary,
  MspClient,
  CustomPermissions,
  TechnicianAccess,
  MspStaffMember,
  MspInvite,
  MspDetails,
  AddStaffResult,
  InvitationInfo,
  ClientEnrollment,
  ClientMsp,
  ClientMspPolicies,
  MspPolicy,
  MspPolicies,
  MspRemoval,
  DefaultPolicyResult,
  MspTemplates,
  TemplateCopy,
} from "@bitwarden/admin-console/common";

@Injectable({ providedIn: "root" })
export class KeykeeperMspApiService extends KeykeeperMspRequests {
  constructor(
    apiService: ApiService,
    private readonly accountService: AccountService,
    private readonly legacyCompatKeyService: LegacyCompatKeyService,
    private readonly encryptService: EncryptService,
    private readonly i18nService: I18nService,
    private readonly syncService: SyncService,
    private readonly sealer: KeykeeperJoinSealer,
    private readonly keyService: KeyService,
  ) {
    super(apiService);
  }

  /**
   * A new organization's quantum-safe parts (DESIGN.md, "Quantum-safe
   * encryption"): its id, made here so the owner's wrap can name it; its own
   * hybrid key pair, the private form under the organization's key; and the
   * organization's key wrapped to the owner's hybrid key. The RSA wrap
   * upstream's makeOrgKey also makes is never sent.
   */
  private async hybridKeysFor(key: OrgKey, userId: UserId) {
    return newOrganizationKeys(
      key,
      { userId, hybridKey: await firstValueFrom(this.keyService.hybridKeyPair$(userId)) },
      async (form) => (await this.encryptService.encryptBytes(form, key)).encryptedString as string,
    );
  }

  /** Leaves an MSP admin's seals and join secrets for its clients. */
  private async putMspSeals(
    mspId: string,
    seals: {
      staff?: { organizationId: string; email: string; seal: string }[];
      joining?: { organizationId: string; seal: string }[];
      secrets?: { organizationId: string; secret: string }[];
      clients?: { organizationId: string; seal: string }[];
    },
  ): Promise<void> {
    await this.apiService.send("PUT", `/keykeeper/msp/${mspId}/seals`, seals, true, false);
  }

  /**
   * The MSP's clients this browser trusts: whose key the person holds and
   * whose client seal for this MSP checks out. Never the person's other
   * organizations, whatever the server lists.
   */
  async trustedClientIds(mspId: string, msp?: MspDetails): Promise<Set<string>> {
    const clients = (msp ?? (await this.get(mspId))).clients;
    return new Set((await this.sealer.trustedClients(mspId, clients)).map((c) => c.id));
  }

  /**
   * Seals, with its key, that a client made before client seals existed, or
   * one that joined with a code, is this MSP's, once an MSP admin says so for
   * that client by name in the console. From then on it's trusted like a
   * client made here. As making a client does, it also seals the places of
   * the staff the console lists as reaching it, so the console's usual
   * confirming lets the rest of them in (DESIGN.md, "An organization that
   * already uses PassBundle").
   */
  async confirmClient(mspId: string, orgId: string): Promise<void> {
    const msp = await this.get(mspId);
    const seal = await this.sealer.clientSeal(orgId, mspId);
    if (seal == null) {
      const client = msp.clients.find((c) => c.id === orgId);
      throw new Error(
        client?.joinedWithCode ? NO_JOINED_CLIENT_KEY_YET(client.name) : NO_CLIENT_KEY_YET,
      );
    }
    await this.putMspSeals(mspId, { clients: [{ organizationId: orgId, seal }] });
    const reaching = msp.staff.filter(
      (s) =>
        s.role === "admin" ||
        reachesEveryClient(s.access ?? undefined) ||
        (s.access?.clients ?? []).includes(orgId),
    );
    const staff = [];
    for (const person of reaching) {
      staff.push(...(await this.sealer.staffSeals([orgId], person.email)));
    }
    if (staff.length > 0) {
      await this.putMspSeals(mspId, { staff });
    }
  }

  /** The MSP's codes nobody has used yet. MSP admins only. */
  async linkCodes(mspId: string): Promise<MspLinkCode[]> {
    return (
      await this.apiService.send("GET", `/keykeeper/msp/${mspId}/link-codes`, null, true, true)
    ).data;
  }

  /** A new code for an organization's owner, with who it's for; its answer has the code, once. */
  async makeLinkCode(mspId: string, label: string): Promise<MspLinkCode> {
    return this.apiService.send(
      "POST",
      `/keykeeper/msp/${mspId}/link-codes`,
      { label: label.trim() === "" ? null : label.trim() },
      true,
      true,
    );
  }

  /** Revokes a code nobody has used: it stops working at once. */
  async revokeLinkCode(mspId: string, codeId: string): Promise<void> {
    await this.apiService.send(
      "DELETE",
      `/keykeeper/msp/${mspId}/link-codes/${codeId}`,
      null,
      true,
      false,
    );
  }

  /**
   * For an organization's own owners: what a code would do, before anything
   * changes (DESIGN.md, "An organization that already uses PassBundle").
   */
  async previewLink(orgId: string, code: string): Promise<LinkPreview> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/msp/link/preview`,
      { code },
      true,
      true,
    );
  }

  /** Joins the organization to the code's MSP; `move` says the owner saw that its MSP now goes first. */
  async joinWithCode(orgId: string, code: string, move: boolean): Promise<LinkResult> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/msp/link`,
      { code, move },
      true,
      true,
    );
  }

  /**
   * Seals a staff member's place in the clients they reach, among those this
   * browser trusts and where this person has a confirmed place as an owner or
   * admin: the server refuses the rest, such as a client that revoked them.
   */
  private async sealStaff(
    mspId: string,
    email: string,
    role: MspRole,
    access: TechnicianAccess | null | undefined,
  ): Promise<void> {
    const msp = await this.get(mspId);
    const trusted = await this.trustedClientIds(mspId, msp);
    const clients = msp.clients
      .filter((c) => trusted.has(c.id) && c.you?.status === 2 && c.you.type <= 1)
      .map((c) => c.id);
    const reached =
      role === "admin" || reachesEveryClient(access ?? undefined)
        ? clients
        : clients.filter((c) => access!.clients.includes(c));
    const staff = await this.sealer.staffSeals(reached, email);
    if (staff.length > 0) {
      await this.putMspSeals(mspId, { staff });
    }
  }

  /**
   * Seals a new organization whose key this browser just made: how people
   * join it (approval or not, no domains yet), its install command's join
   * secret, the places of staff who reach every client, and, for an MSP's
   * client, that it's that MSP's.
   */
  private async sealNew(
    key: OrgKey,
    orgId: string,
    autoConfirm: boolean,
    withSecret: boolean,
    staffEmails: string[],
    mspId?: string,
  ) {
    const seals = new KeykeeperJoinSeals();
    const joinKey = await seals.joinKey(key.toEncoded());
    return {
      client: mspId == null ? undefined : await seals.clientSeal(joinKey, orgId, mspId),
      // It follows the default: its MSP's, or the server's outside an MSP.
      // Nothing has been seen for a new organization, so it's sealed now.
      joining: await seals.joiningSeal(
        joinKey,
        orgId,
        autoConfirm,
        [],
        "default",
        joiningSealedAt(new Date(), null),
      ),
      secret: withSecret
        ? (await this.encryptService.encryptString(seals.newJoinSecret(), key)).encryptedString
        : undefined,
      staff: await Promise.all(
        staffEmails.map(async (email) => ({
          organizationId: orgId,
          email,
          seal: await seals.staffSeal(joinKey, orgId, email),
        })),
      ),
    };
  }

  /** Sets the organization's own setting, sealed. */
  override async setOrgJoining(orgId: string, joining: Joining): Promise<OrgJoining> {
    const current = await this.getOrgJoining(orgId);
    const seal = await this.sealer.resealJoining(
      orgId,
      joining.autoConfirm,
      reported(current),
      "own",
    );
    const saved = await super.setOrgJoining(orgId, joining, seal);
    await this.sealer.remember({ [orgId]: seal });
    return saved;
  }

  /**
   * Puts the organization back on its MSP's default, or the server's, sealed
   * with the default the person saw when they chose it, never a second answer
   * from the server: if the default changed since, nothing changes. From the
   * MSP console (`mspId`), only for a client this browser trusts.
   */
  async useDefaultJoining(
    orgId: string,
    seenDefault: boolean,
    mspId?: string,
  ): Promise<OrgJoining> {
    if (mspId != null && !(await this.trustedClientIds(mspId)).has(orgId)) {
      throw new Error(UNTRUSTED_CLIENT);
    }
    const current = await this.getOrgJoining(orgId);
    if (current.default.autoConfirm !== seenDefault) {
      throw new Error("The default changed since this page loaded. Reload and try again.");
    }
    const seal = await this.sealer.resealJoining(orgId, seenDefault, reported(current), "default");
    const saved = await super.resetOrgJoining(orgId, seal);
    await this.sealer.remember({ [orgId]: seal });
    return saved;
  }

  /**
   * Sets the MSP's default, with a new seal for each client that follows it:
   * only clients this browser trusts (`trustedClientIds`), and only those
   * whose current seal says they follow the default (version 2 joining
   * seals say where the setting comes from) as the admin saw it (`seen`).
   * The server drops the seal of any other client it lists as following, so
   * its joins wait for approval until someone saves its setting. An
   * organization that isn't a client never gets "let people in" this way,
   * and neither does a client whose own setting differs from the default the
   * admin saw, or one that chose its own setting, even the same as the
   * default. See DESIGN.md, "Changing the MSP's default safely".
   */
  async saveMspJoining(mspId: string, joining: Joining, seen: Joining): Promise<MspJoining> {
    const [current, trusted] = await Promise.all([
      this.getMspJoining(mspId),
      this.trustedClientIds(mspId),
    ]);
    if (current.default.autoConfirm !== seen.autoConfirm) {
      throw new Error("The default changed since this page loaded. Reload and try again.");
    }
    const seals: Record<string, string> = {};
    for (const client of current.following ?? []) {
      const followed = {
        autoConfirm: seen.autoConfirm,
        domains: client.domains,
        seal: client.seal,
      };
      if (
        !trusted.has(client.organizationId) ||
        !(await this.sealer.vouches(client.organizationId, followed, "default"))
      ) {
        continue;
      }
      const seal = await this.sealer.joiningSeal(
        client.organizationId,
        joining.autoConfirm,
        client.domains,
        "default",
      );
      if (seal != null) {
        seals[client.organizationId] = seal;
      }
    }
    const saved = await super.setMspJoining(mspId, joining, seals);
    await this.sealer.remember(seals);
    return saved;
  }

  /**
   * The MSPs the person is staff of, and whether this server lets them set
   * one up (MSP_SIGNUPS_ALLOWED), in one request, for the console.
   */
  async listForConsole(): Promise<{ msps: MspSummary[]; setUpAllowed: boolean }> {
    return readMspList(await this.apiService.send("GET", "/keykeeper/msp", null, true, true));
  }

  async create(name: string): Promise<MspSummary> {
    return this.apiService.send("POST", "/keykeeper/msp", { name }, true, true);
  }

  /**
   * Creates a client organization, with its keys made here, like upstream's
   * new organization. The Business preset also gets "Everyone" and "Admins"
   * collections; the server turns on its policies. `owner` is the email of one
   * of the client's own people, whom the server invites as its owner (needed
   * where plans are enforced). Returns the new client's id.
   */
  async createClient(
    mspId: string,
    name: string,
    preset: ClientPreset,
    owner?: string,
  ): Promise<string> {
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const [, key] = await this.legacyCompatKeyService.makeOrgKey<OrgKey>(userId);
    const [publicKey, encryptedPrivateKey] = await this.legacyCompatKeyService.makeKeyPair(key);
    const hybrid = await this.hybridKeysFor(key, userId);
    const business = preset === "business";
    const collectionName = await this.encryptService.encryptString(
      business ? "Everyone" : this.i18nService.t("defaultCollection"),
      key,
    );
    const adminsCollectionName = business
      ? (await this.encryptService.encryptString("Admins", key)).encryptedString
      : undefined;
    const created = await this.apiService.send(
      "POST",
      `/keykeeper/msp/${mspId}/clients`,
      {
        name,
        preset,
        collectionName: collectionName.encryptedString,
        adminsCollectionName,
        key: hybrid.ownerKey,
        keys: { publicKey, encryptedPrivateKey: encryptedPrivateKey.encryptedString },
        keykeeperId: hybrid.keykeeperId,
        keykeeperKemPublicKey: hybrid.keykeeperKemPublicKey,
        keykeeperKemPrivateKey: hybrid.keykeeperKemPrivateKey,
        ...(owner != null && owner.trim() !== "" ? { owner: owner.trim() } : {}),
      },
      true,
      true,
    );
    await this.apiService.refreshIdentityToken();
    await this.syncService.fullSync(true);
    // Sealed with the key made here: that it's this MSP's client, the MSP's
    // default for how people join, a join secret for the install command,
    // and the staff who reach every client, as the console lists them.
    const msp = await this.get(mspId);
    const joining = await this.getMspJoining(mspId);
    const everyClient = [
      ...msp.staff.filter((s) => s.role === "admin" || reachesEveryClient(s.access ?? undefined)),
      ...msp.invites.filter((i) => i.role === "admin" || reachesEveryClient(i.access ?? undefined)),
    ].map((s) => s.email);
    const sealed = await this.sealNew(
      key,
      created.id,
      joining.default.autoConfirm,
      true,
      everyClient,
      mspId,
    );
    await this.putMspSeals(mspId, {
      clients: [{ organizationId: created.id, seal: sealed.client! }],
      staff: sealed.staff,
      joining: [{ organizationId: created.id, seal: sealed.joining }],
      secrets: [{ organizationId: created.id, secret: sealed.secret! }],
    });
    await this.sealer.remember({ [created.id]: sealed.joining });
    return created.id;
  }

  /**
   * Creates an organization outside any MSP, owned by the person, with its
   * keys made the way upstream's "New organization" makes them. The Business
   * preset also gets "Everyone" and "Admins" collections, its policies, and an
   * install command; a family is remembered as made as one, which gives it the
   * family invite link on any server. Returns its id.
   */
  async createOrganization(name: string, preset: OrganizationPreset): Promise<string> {
    const account = await firstValueFrom(this.accountService.activeAccount$);
    const userId = account!.id;
    const [, key] = await this.legacyCompatKeyService.makeOrgKey<OrgKey>(userId);
    const [publicKey, encryptedPrivateKey] = await this.legacyCompatKeyService.makeKeyPair(key);
    const hybrid = await this.hybridKeysFor(key, userId);
    const business = preset === "business";
    const collectionName = await this.encryptService.encryptString(
      business ? "Everyone" : this.i18nService.t("defaultCollection"),
      key,
    );
    const adminsCollectionName = business
      ? (await this.encryptService.encryptString("Admins", key)).encryptedString
      : undefined;
    const created = await this.apiService.send(
      "POST",
      "/keykeeper/organizations",
      {
        name,
        preset,
        billingEmail: account!.email,
        collectionName: collectionName.encryptedString,
        adminsCollectionName,
        key: hybrid.ownerKey,
        keys: { publicKey, encryptedPrivateKey: encryptedPrivateKey.encryptedString },
        keykeeperId: hybrid.keykeeperId,
        keykeeperKemPublicKey: hybrid.keykeeperKemPublicKey,
        keykeeperKemPrivateKey: hybrid.keykeeperKemPrivateKey,
      },
      true,
      true,
    );
    await this.apiService.refreshIdentityToken();
    await this.syncService.fullSync(true);
    // Sealed with the key made here: people are let in on their own (the
    // server's default), and the Business preset's install command gets a
    // join secret.
    const sealed = await this.sealNew(key, created.id, true, business, []);
    await this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${created.id}/seals`,
      { joining: sealed.joining, secret: sealed.secret },
      true,
      false,
    );
    await this.sealer.remember({ [created.id]: sealed.joining });
    return created.id;
  }

  /**
   * A company's own organization's install command, or for an MSP's client,
   * which IT provider manages it. Anyone but its owners and admins gets "not found".
   */
  async getOrgEnrollment(
    orgId: string,
  ): Promise<ClientEnrollment | { provider: string; removedSinceToken?: number }> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/enrollment`,
      null,
      true,
      true,
    );
  }

  /** Makes a company's own install command, or replaces it so commands with the old token stop working for new joins. */
  async replaceOrgEnrollment(orgId: string): Promise<ClientEnrollment> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/enrollment`,
      { secret: await this.sealer.newSecret(orgId) },
      true,
      true,
    );
  }

  /** Gives a company's own install command a join secret, keeping its token. */
  async setOrgEnrollmentSecret(orgId: string): Promise<void> {
    await this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/seals`,
      { secret: await this.sealer.newSecret(orgId) },
      true,
      false,
    );
  }

  /** Limits a company's own install command to accounts at these email domains; none lets anyone join. */
  async setOrgEnrollmentDomains(orgId: string, domains: string[]): Promise<ClientEnrollment> {
    const seal = await this.domainsSeal(orgId, domains);
    const saved = await this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/enrollment/domains`,
      { domains, seal },
      true,
      true,
    );
    await this.sealer.remember({ [orgId]: seal });
    return saved;
  }

  /** The seal for an organization's new email domains, as the server will keep them. */
  private async domainsSeal(orgId: string, domains: string[]): Promise<string | undefined> {
    const current = await this.getOrgJoining(orgId);
    return this.sealer.sealDomains(orgId, normalizeDomains(domains), reported(current));
  }

  // Provisioning from Microsoft Entra ID (DESIGN.md, "Provisioning from Entra ID").

  /** The organization's Provisioning page. Anyone but those who manage it gets "not found". */
  async getProvisioning(orgId: string): Promise<ProvisioningView> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/provisioning`,
      null,
      true,
      true,
    );
  }

  /**
   * Makes the organization's provisioning token, or replaces it, with the
   * person's proof (ChangeVerification); the answer carries it once.
   */
  async makeProvisioningToken(
    orgId: string,
    verification: ChangeVerification,
  ): Promise<ProvisioningView> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/provisioning/token`,
      verificationFields(verification),
      true,
      true,
    );
  }

  async revokeProvisioningToken(orgId: string): Promise<ProvisioningView> {
    return this.apiService.send(
      "DELETE",
      `/keykeeper/organizations/${orgId}/provisioning/token`,
      null,
      true,
      true,
    );
  }

  /**
   * Lets in people the directory invited: this browser seals their
   * invitations, as it does for invitations sent from the Members page, for
   * the people its person chose from the waiting list.
   */
  async letInProvisioned(orgId: string, emails: string[]): Promise<ProvisioningView> {
    const seals = await this.sealer.inviteSeals(orgId, emails);
    const list = emails
      .filter((e) => seals[e] != null)
      .map((email) => ({ email, seal: seals[email] }));
    if (list.length !== emails.length) {
      throw new Error(NO_ORG_KEY_YET);
    }
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/provisioning/seals`,
      { seals: list },
      true,
      true,
    );
  }

  // Single sign-on with Microsoft Entra ID (DESIGN.md, "Sign in with Microsoft Entra ID").

  /** The organization's Single sign-on page. Anyone but those who manage it gets "not found". */
  /**
   * Two-step login for an organization's admins: whether it's required, and
   * who it covers without a method that counts. Owners and admins (and the
   * MSP's admins) only; anyone else gets "not found".
   */
  async getOrgAdminTwoStep(orgId: string): Promise<OrgAdminTwoStep> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/admin-two-step`,
      null,
      true,
      true,
    );
  }

  /**
   * Whether the organization allows assisted password change on its items.
   * Owners and admins (and the MSP's admins) only; anyone else gets "not found".
   */
  async getOrgPasswordChange(orgId: string): Promise<OrgPasswordChange> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/password-change`,
      null,
      true,
      true,
    );
  }

  /** Allows it, or turns it off. It needs no proof: it lets nobody in. */
  async setOrgPasswordChange(orgId: string, allowed: boolean): Promise<OrgPasswordChange> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/password-change`,
      { allowed },
      true,
      true,
    );
  }

  /**
   * What the organization does with the browsers' own card and address
   * autofill. Owners and admins (and the MSP's admins) only; anyone else gets
   * "not found".
   */
  async getOrgBrowserAutofill(orgId: string): Promise<OrgBrowserAutofill> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/browser-autofill`,
      null,
      true,
      true,
    );
  }

  /** Changes it. It needs no proof: it changes a browser feature, not who gets in. */
  async setOrgBrowserAutofill(
    orgId: string,
    mode: OrgBrowserAutofill["mode"],
  ): Promise<OrgBrowserAutofill> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/browser-autofill`,
      { mode },
      true,
      true,
    );
  }

  /**
   * Turns it on or off, with the person's proof (ChangeVerification), and
   * with `everyone`, for everyone else too (it needs `required`). Without
   * `everyone`, that part stays as it is.
   */
  async setOrgAdminTwoStep(
    orgId: string,
    required: boolean,
    verification: ChangeVerification,
    everyone?: boolean,
  ): Promise<OrgAdminTwoStep> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/admin-two-step`,
      { required, ...(everyone == null ? {} : { everyone }), ...verificationFields(verification) },
      true,
      true,
    );
  }

  /**
   * An organization's "Members' own passwords", for its owners and admins (and
   * its MSP's admins); "not found" for anyone else. See DESIGN.md, "Members'
   * own passwords".
   */
  async getOrgMemberHealth(orgId: string): Promise<OrgMemberHealthSetting> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/member-health-setting`,
      null,
      true,
      true,
    );
  }

  /** Turns it on or off; off deletes the numbers no other organization sees. */
  async setOrgMemberHealth(orgId: string, enabled: boolean): Promise<OrgMemberHealthSetting> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/member-health-setting`,
      { enabled },
      true,
      true,
    );
  }

  /**
   * An organization's "Browser extensions on computers", for its owners and
   * admins (and its MSP's admins); "not found" for anyone else. See
   * DESIGN.md, "Browser extension management".
   */
  async getOrgExtensionInventory(orgId: string): Promise<OrgExtensionInventorySetting> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/extension-inventory-setting`,
      null,
      true,
      true,
    );
  }

  /** Turns it on or off; off deletes the reports no other organization sees. */
  async setOrgExtensionInventory(
    orgId: string,
    enabled: boolean,
  ): Promise<OrgExtensionInventorySetting> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/extension-inventory-setting`,
      { enabled },
      true,
      true,
    );
  }

  /**
   * Whether the person has set up a two-step login method that counts for an
   * owner's, admin's, or MSP staff's role, as the server decides it: an
   * authenticator app, a security key or passkey, or Duo with the server's
   * own Duo account (not email codes, nor Duo with their own Duo application).
   */
  async hasQualifyingTwoStep(): Promise<boolean> {
    const info = await this.apiService.send("GET", "/keykeeper/two-step-setup", null, true, true);
    return info?.qualifying === true;
  }

  /**
   * The caller's roles that the server joined them to without asking (a
   * server that sends no email), where the organization requires two-step
   * login for them. Two-step login for admins doesn't count one until they
   * accept it.
   */
  async unacceptedRoles(): Promise<UnacceptedRole[]> {
    const listed = await this.apiService.send(
      "GET",
      "/keykeeper/organizations/unaccepted",
      null,
      true,
      true,
    );
    return (listed?.data ?? []) as UnacceptedRole[];
  }

  /**
   * Accepts a role the server joined the caller to without asking. One that
   * was revoked until they accept it comes back, so the vault syncs to show
   * the organization again (unless accepting signed them out).
   */
  async acceptRole(role: UnacceptedRole): Promise<void> {
    await this.apiService.send(
      "POST",
      `/keykeeper/organizations/${role.organizationId}/accept`,
      null,
      true,
      true,
    );
    if (role.revoked) {
      await this.syncService.fullSync(true).catch((): boolean => false);
    }
  }

  /** The MSP's two-step login: its staff, and each client's own admins. */
  async getMspTwoStep(mspId: string): Promise<MspTwoStep> {
    return this.apiService.send("GET", `/keykeeper/msp/${mspId}/two-step`, null, true, true);
  }

  /**
   * Whether everyone on the MSP's staff must use two-step login. MSP admins
   * only, with the person's proof (ChangeVerification).
   */
  async setMspStaffTwoStep(
    mspId: string,
    staffRequired: boolean,
    verification: ChangeVerification,
  ): Promise<MspTwoStep> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/msp/${mspId}/two-step`,
      { staffRequired, ...verificationFields(verification) },
      true,
      true,
    );
  }

  async getSso(orgId: string): Promise<SsoView> {
    return this.apiService.send("GET", `/keykeeper/organizations/${orgId}/sso`, null, true, true);
  }

  /**
   * Saves the settings, with the person's proof (ChangeVerification). The
   * server checks that Microsoft knows the tenant before turning it on.
   */
  async saveSso(
    orgId: string,
    settings: SsoSettings,
    verification: ChangeVerification,
  ): Promise<SsoView> {
    return this.apiService.send(
      "PUT",
      `/keykeeper/organizations/${orgId}/sso`,
      { ...settings, ...verificationFields(verification) },
      true,
      true,
    );
  }

  async addSsoDomain(orgId: string, domain: string): Promise<SsoView> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/sso/domains`,
      { domain },
      true,
      true,
    );
  }

  /** Looks for the domain's TXT record now. */
  async verifySsoDomain(orgId: string, domainId: string): Promise<SsoView> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/sso/domains/${domainId}/verify`,
      null,
      true,
      true,
    );
  }

  async removeSsoDomain(orgId: string, domainId: string): Promise<SsoView> {
    return this.apiService.send(
      "DELETE",
      `/keykeeper/organizations/${orgId}/sso/domains/${domainId}`,
      null,
      true,
      true,
    );
  }

  /** With Require single sign-on on, replaces the API keys of the members it covers. */
  async rotateSsoApiKeys(orgId: string): Promise<SsoView> {
    return this.apiService.send(
      "POST",
      `/keykeeper/organizations/${orgId}/sso/rotate-api-keys`,
      null,
      true,
      true,
    );
  }

  /** Unlinks an account: its person's next sign-in links again, under the rules. */
  async unlinkSso(orgId: string, userId: string): Promise<SsoView> {
    return this.apiService.send(
      "DELETE",
      `/keykeeper/organizations/${orgId}/sso/links/${userId}`,
      null,
      true,
      true,
    );
  }

  /** Adds a template, or changes its source or which clients get it. */
  async setTemplate(
    mspId: string,
    templateId: string,
    template: { sourceCipherId: string; allClients: boolean; clients: string[] },
  ): Promise<void> {
    await this.apiService.send(
      "PUT",
      `/keykeeper/msp/${mspId}/templates/${templateId}`,
      template,
      true,
      true,
    );
  }

  /** Stops sending a template. Its copies stay unless they were deleted first. */
  async stopTemplate(mspId: string, templateId: string): Promise<void> {
    await this.apiService.send(
      "DELETE",
      `/keykeeper/msp/${mspId}/templates/${templateId}`,
      null,
      true,
      false,
    );
  }

  /** The MSP's audit log, newest first, older than `before` if given. */
  async listEvents(mspId: string, before?: string, limit = 50): Promise<MspEvent[]> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) {
      query.set("before", before);
    }
    return (
      await this.apiService.send("GET", `/keykeeper/msp/${mspId}/events?${query}`, null, true, true)
    ).data;
  }

  /** A client's enrollment token, for its RMM install command. */
  async getEnrollment(mspId: string, orgId: string): Promise<ClientEnrollment> {
    return this.apiService.send(
      "GET",
      `/keykeeper/msp/${mspId}/clients/${orgId}/enrollment`,
      null,
      true,
      true,
    );
  }

  /** Replaces a client's enrollment token; install commands with the old one stop working for new joins. */
  async replaceEnrollment(mspId: string, orgId: string): Promise<ClientEnrollment> {
    return this.apiService.send(
      "POST",
      `/keykeeper/msp/${mspId}/clients/${orgId}/enrollment`,
      { secret: await this.sealer.newSecret(orgId) },
      true,
      true,
    );
  }

  /** Gives a client's install command a join secret, keeping its token. MSP admins. */
  async setEnrollmentSecret(mspId: string, orgId: string): Promise<void> {
    const secret = await this.sealer.newSecret(orgId);
    if (secret != null) {
      await this.putMspSeals(mspId, { secrets: [{ organizationId: orgId, secret }] });
    }
  }

  /** Limits a client's install command to accounts at these email domains; none lets anyone join. */
  async setEnrollmentDomains(
    mspId: string,
    orgId: string,
    domains: string[],
  ): Promise<ClientEnrollment> {
    const seal = await this.domainsSeal(orgId, domains);
    const saved = await this.apiService.send(
      "PUT",
      `/keykeeper/msp/${mspId}/clients/${orgId}/enrollment/domains`,
      { domains, seal },
      true,
      true,
    );
    await this.sealer.remember({ [orgId]: seal });
    return saved;
  }

  /** For a client's owners and admins: the MSP that manages the organization, and its staff there. */
  async getOrganizationMsp(orgId: string): Promise<ClientMsp> {
    return this.apiService.send("GET", `/keykeeper/organizations/${orgId}/msp`, null, true, true);
  }

  /**
   * For a client's own owners and admins: what its MSP did in the
   * organization, newest first, older than `before` (DESIGN.md, "The client
   * sees its MSP's actions"). An organization without an MSP has none.
   */
  async getOrganizationMspActivity(
    orgId: string,
    before?: string,
    limit = 10,
  ): Promise<{ msp: { id: string; name: string } | null; data: ClientMspEvent[] }> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) {
      query.set("before", before);
    }
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/msp/activity?${query}`,
      null,
      true,
      true,
    );
  }

  /**
   * Each staff member's fingerprint phrase, by account id, made here with
   * upstream's code from the public key the server gives for them
   * (DESIGN.md, "Key fingerprints").
   */
  async staffFingerprints(staff: MspStaffMember[]): Promise<Map<string, string>> {
    return staffPhrases(staff);
  }

  /**
   * The same phrases for any of an MSP's people the server gives a key for,
   * by account id: for a client's Members page, where its own owners confirm
   * them (DESIGN.md, "An organization that already uses PassBundle").
   */
  async staffPhrases(people: StaffKey[]): Promise<Map<string, string>> {
    return staffPhrases(people);
  }

  /**
   * For whoever can open a client's Policies page: its MSP, the policies the
   * MSP requires for every client, and the organization's own settings.
   */
  async getClientMspPolicies(orgId: string): Promise<ClientMspPolicies> {
    return this.apiService.send(
      "GET",
      `/keykeeper/organizations/${orgId}/msp-policies`,
      null,
      true,
      true,
    );
  }

  async getPolicies(mspId: string): Promise<MspPolicies> {
    return this.apiService.send("GET", `/keykeeper/msp/${mspId}/policies`, null, true, true);
  }

  /**
   * Changes a default, and with it every client that follows it; `keep` names
   * following clients to leave as they are. `required` makes it required for
   * every client, or a default again; left out, it stays as it is.
   */
  async setDefaultPolicy(
    mspId: string,
    type: number,
    policy: { enabled: boolean; data: any },
    keep: string[] = [],
    required?: boolean,
  ): Promise<DefaultPolicyResult> {
    const result: DefaultPolicyResult = await this.apiService.send(
      "PUT",
      `/keykeeper/msp/${mspId}/policies/${type}`,
      { ...policy, keep, ...(required == null ? {} : { required }) },
      true,
      true,
    );
    await this.syncChangedPolicies(result);
    return result;
  }

  /** Puts clients back on the default for one policy, replacing their own setting. */
  async useDefaultPolicy(
    mspId: string,
    type: number,
    clients: string[],
  ): Promise<Omit<DefaultPolicyResult, "kept">> {
    const result: Omit<DefaultPolicyResult, "kept"> = await this.apiService.send(
      "POST",
      `/keykeeper/msp/${mspId}/policies/${type}/apply`,
      { clients },
      true,
      true,
    );
    await this.syncChangedPolicies(result);
    return result;
  }

  /**
   * Clients' policies reach this vault when it syncs, and nothing tells it to
   * sync when a default changes them. Upstream's admin console puts a policy
   * it saves straight into the vault; after a default changed clients, a sync
   * does the same, so their admin consoles act on it at once, such as
   * offering Recover account right after account recovery is turned on.
   */
  private async syncChangedPolicies(result: { changed?: unknown[] }) {
    if ((result.changed?.length ?? 0) > 0) {
      await this.syncService.fullSync(true);
    }
  }

  /**
   * For a client's own owners: removes the MSP and all of its staff from the
   * organization, and what they made there. Says what went.
   */
  async removeOrganizationMsp(orgId: string): Promise<MspRemoval> {
    return this.apiService.send(
      "DELETE",
      `/keykeeper/organizations/${orgId}/msp`,
      null,
      true,
      true,
    );
  }

  /** Adds someone to the staff. A technician gets `access`, or every client as admin without it. */
  async addStaff(
    mspId: string,
    email: string,
    role: MspRole,
    access?: TechnicianAccess,
  ): Promise<AddStaffResult> {
    const result: AddStaffResult = await this.apiService.send(
      "POST",
      `/keykeeper/msp/${mspId}/staff`,
      { email, role, access: role === "technician" ? access : undefined },
      true,
      true,
    );
    await this.sealStaff(mspId, email, role, role === "technician" ? access : null);
    return result;
  }

  /**
   * The staff member the admin acted on, as the console showed them: their
   * staff seals name this email, never a fresh answer from the server, which
   * a hacked one could change to an address of its own between the page
   * loading and the change. If the server now says that person has another
   * email, nothing changes.
   */
  private async checkStaffEmail(mspId: string, person: StaffRow): Promise<void> {
    const now = (await this.get(mspId)).staff.find((s) => s.userId === person.userId)?.email;
    if (now == null || now.toLowerCase() !== person.email.toLowerCase()) {
      throw new Error(STAFF_EMAIL_CHANGED(person.email));
    }
  }

  /** Changes a technician's access, in every client at once, and seals the email the admin saw. */
  async setAccess(
    mspId: string,
    person: StaffRow,
    access: TechnicianAccess,
  ): Promise<TechnicianAccess> {
    await this.checkStaffEmail(mspId, person);
    const saved: TechnicianAccess = await this.apiService.send(
      "PUT",
      `/keykeeper/msp/${mspId}/staff/${person.userId}/access`,
      access,
      true,
      true,
    );
    await this.sealStaff(mspId, person.email, "technician", saved);
    return saved;
  }

  async cancelInvite(mspId: string, inviteId: string): Promise<void> {
    await this.apiService.send(
      "DELETE",
      `/keykeeper/msp/${mspId}/invites/${inviteId}`,
      null,
      true,
      false,
    );
  }

  async invitationInfo(token: string): Promise<InvitationInfo> {
    return this.apiService.send("POST", "/keykeeper/msp/invites/info", { token }, true, true);
  }

  async acceptInvitation(token: string): Promise<{ mspId: string; role: MspRole }> {
    return this.apiService.send("POST", "/keykeeper/msp/invites/accept", { token }, true, true);
  }

  /** Changes a staff member's role; a new admin's places are sealed with the email the admin saw. */
  async changeRole(mspId: string, person: StaffRow, role: MspRole): Promise<void> {
    if (role === "admin") {
      await this.checkStaffEmail(mspId, person);
    }
    await this.apiService.send(
      "PUT",
      `/keykeeper/msp/${mspId}/staff/${person.userId}`,
      { role },
      true,
      false,
    );
    if (role === "admin") {
      await this.sealStaff(mspId, person.email, role, null);
    }
  }

  /** An MSP's site rules and the fixes its staff shared. MSP admins. */
  async getSiteFixes(mspId: string): Promise<MspSiteFixes> {
    return this.apiService.send("GET", `/keykeeper/msp/${mspId}/site-fixes`, null, true, true);
  }

  /** Applies a fix to every client at once. */
  async addSiteRule(mspId: string, fix: SiteFixView): Promise<void> {
    const { host, field, fill } = fix;
    await this.apiService.send(
      "POST",
      `/keykeeper/msp/${mspId}/site-rules`,
      { host, field, fill },
      true,
      true,
    );
  }

  async removeSiteRule(mspId: string, ruleId: string): Promise<void> {
    await this.apiService.send(
      "DELETE",
      `/keykeeper/msp/${mspId}/site-rules/${ruleId}`,
      null,
      true,
      false,
    );
  }

  async removeStaff(mspId: string, userId: string): Promise<void> {
    await this.apiService.send(
      "DELETE",
      `/keykeeper/msp/${mspId}/staff/${userId}`,
      null,
      true,
      false,
    );
  }
}
