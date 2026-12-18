// Keykeeper: background work, so people get in and clients stay set up
// without anyone opening a console. It confirms members waiting for their org
// key in every organization where the person is an owner or admin and that
// confirms automatically (giving the org key the normal way, encrypted to the
// member's public key), when something the server can't forge vouches for
// them (join-checks.ts), makes the folder of their own that a member the
// organization's "Remove individual vault" binds gets, where a confirm didn't
// make it, and keeps MSP clients' copies of the MSP's templates current, only
// in clients whose client seal this device checks. All of it needs the
// person's unlocked keys, so this runs in the web vault and the browser
// extension while they're unlocked.
// See DESIGN.md, "Joining", "MSP console", "MSP templates", and "Work and
// personal".

import {
  EMPTY,
  Observable,
  Subject,
  debounceTime,
  firstValueFrom,
  interval,
  merge,
  switchMap,
} from "rxjs";

import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { plainErrorMessage } from "@bitwarden/common/platform/keykeeper/plain-errors";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { SyncService } from "@bitwarden/common/platform/sync";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { templateDefinition } from "@bitwarden/common/vault/keykeeper/templates";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { CollectionService } from "../collections";
import { OrganizationUserService } from "../organization-user";

import { KeykeeperJoinChecks } from "./join-checks";
import { KeykeeperMspRequests } from "./msp-requests";
import {
  KeykeeperTemplateSender,
  templateShareProblem,
  templateSourceProblem,
} from "./msp-template-sender";
import { knownItems, templateRows } from "./msp-template-status";
import { MspDetails, MspTemplates, PendingMember } from "./msp-types";
import { KeykeeperScriptRefresher } from "./script-refresh";

const CONFIRMED = 2;
/** Waits for a burst of changes, such as a sync, to settle. */
const SETTLE_MS = 3000;
/** How often to look again while unlocked. */
const EVERY_MS = 5 * 60 * 1000;

export type ConfirmResult = { confirmed: number; failed: string[] };

/** Someone an app let in on its own, for the notice on that device. */
export type LetIn = { email: string; organizationName: string };

export class KeykeeperMspWork {
  private running: Promise<string[]> | null = null;
  private rerun = false;
  /**
   * Template copies that failed this session, by template, client, and source
   * version. Automatic runs skip them so a lasting failure can't repeat
   * forever; a run with `retry` tries them again.
   */
  private readonly failed = new Set<string>();
  /** Whether the server has the own folders' routes; an older one answers 404 once. */
  private ownFoldersOnServer = true;
  private readonly updated = new Subject<void>();
  /** Emits after members were confirmed or template copies written. */
  readonly updated$: Observable<void> = this.updated.asObservable();
  private readonly letIn = new Subject<LetIn>();
  /** Each person let in on its own, so the device can say so. */
  readonly letIn$: Observable<LetIn> = this.letIn.asObservable();

  constructor(
    private readonly requests: KeykeeperMspRequests,
    private readonly sender: KeykeeperTemplateSender,
    private readonly accountService: AccountService,
    private readonly authService: AuthService,
    private readonly cipherService: CipherService,
    private readonly organizationService: OrganizationService,
    /** The person's shared folders, for whether they can share a template's item. */
    private readonly collectionService: CollectionService,
    private readonly organizationUserService: OrganizationUserService,
    private readonly syncService: SyncService,
    private readonly joinChecks: KeykeeperJoinChecks,
    /** Keeps script tokens' copies current, in any app that can (docs/script-access.md). */
    private readonly scripts?: KeykeeperScriptRefresher,
  ) {}

  /**
   * Runs whenever the person unlocks, whenever their items change, and every
   * few minutes while unlocked, so someone who accepts an invitation gets in
   * soon even if nothing else happens. (The extension's background can sleep,
   * so it also sets a browser alarm; see apps/browser/src/keykeeper/msp-work.ts.)
   */
  start() {
    this.accountService.activeAccount$
      .pipe(
        switchMap((account) =>
          account == null
            ? EMPTY
            : this.authService
                .authStatusFor$(account.id)
                .pipe(
                  switchMap((status) =>
                    status === AuthenticationStatus.Unlocked
                      ? merge(this.cipherService.ciphers$(account.id), interval(EVERY_MS))
                      : EMPTY,
                  ),
                ),
        ),
        debounceTime(SETTLE_MS),
      )
      .subscribe(() => void this.run());
  }

  /**
   * Confirms waiting members and brings templates up to date in every MSP the
   * person is staff of. One run at a time; a request during one runs once
   * more after it. Never throws; resolves to what failed, in sentences.
   */
  async run(retry = false): Promise<string[]> {
    if (retry) {
      this.failed.clear();
    }
    if (this.running != null) {
      this.rerun = true;
      return this.running;
    }
    this.running = this.runOnce()
      .catch((e: unknown) => [plainErrorMessage(e)])
      .finally(() => {
        this.running = null;
        if (this.rerun) {
          this.rerun = false;
          void this.run();
        }
      });
    return this.running;
  }

  private async runOnce(): Promise<string[]> {
    if ((await this.authService.getAuthStatus()) !== AuthenticationStatus.Unlocked) {
      return [];
    }
    const failures: string[] = [];
    let changed = false;
    // confirmWaiting tells listeners itself when it confirmed someone.
    failures.push(...(await this.confirmWaiting()).failed);
    // After confirming, so someone just let in gets theirs in the same run if
    // their confirm didn't make it.
    failures.push(...(await this.makeOwnFolders()));
    failures.push(...((await this.scripts?.refresh()) ?? []));
    for (const summary of await this.requests.list()) {
      if (summary.role === "admin") {
        const templates = await this.updateTemplates(summary.id);
        changed ||= templates.wrote;
        failures.push(...templates.failures);
      }
    }
    if (changed) {
      this.updated.next();
    }
    return failures;
  }

  /**
   * Confirms everyone waiting in the organizations where this person is an
   * owner or admin and that confirm automatically, when something the server
   * can't forge vouches for them. The rest are left for an admin.
   */
  private async confirmWaiting(): Promise<ConfirmResult> {
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const organizations = await firstValueFrom(this.organizationService.organizations$(userId));
    // Only owners and admins confirm; don't ask the server otherwise.
    if (!organizations.some((o) => o.isOwner || o.isAdmin)) {
      return { confirmed: 0, failed: [] };
    }
    const { pending, joining } = await this.requests.organizationsWaiting();
    // Every organization's joining seal, whether or not anyone is waiting,
    // so this device never goes back to an older setting than it has seen.
    await this.joinChecks.learnJoining(userId, joining);
    return this.confirm(pending.filter((p) => p.autoConfirm));
  }

  /**
   * Makes the folder of their own that each member the organization's "Remove
   * individual vault" binds gets, where no confirm made it (the policy turned
   * on after they joined, say), in the organizations where this person is an
   * owner or admin: named as upstream's confirm names it, "My Items" encrypted
   * with the organization's key, which the server never has. A failure is
   * said once a session, like a template copy's (DESIGN.md, "Work and
   * personal", "When no confirm made it").
   */
  private async makeOwnFolders(): Promise<string[]> {
    if (!this.ownFoldersOnServer) {
      return [];
    }
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const organizations = await firstValueFrom(this.organizationService.organizations$(userId));
    const ownerOrAdmin = (id: string) =>
      organizations.find((o) => o.id === id && (o.isOwner || o.isAdmin));
    if (!organizations.some((o) => o.isOwner || o.isAdmin)) {
      return [];
    }
    const missing = await this.requests.ownFoldersMissing();
    if (missing == null) {
      this.ownFoldersOnServer = false;
      return [];
    }
    const failures: string[] = [];
    let made = false;
    for (const m of missing) {
      // Only where this person is an owner or admin, whatever the server lists.
      const organization = ownerOrAdmin(m.organizationId);
      const key = `own-folder:${m.organizationId}:${m.memberId}`;
      if (organization == null || this.failed.has(key)) {
        continue;
      }
      try {
        const name = await firstValueFrom(
          this.organizationUserService.keykeeperOwnFolderName(organization),
        );
        made =
          (await this.requests.makeOwnFolder(organization.id, m.memberId, name)).created || made;
      } catch (e) {
        this.failed.add(key);
        failures.push(`${m.email}'s own folder in ${organization.name}: ${plainErrorMessage(e)}`);
      }
    }
    if (made) {
      this.updated.next();
    }
    return failures;
  }

  /**
   * Confirms the memberships waiting in an MSP's clients that this person can
   * confirm, when the MSP console opens, on the same terms as the background.
   * The rest are left for an admin's Confirm on their client's Members page,
   * which shows the person's fingerprint.
   */
  async confirmPending(mspId: string): Promise<ConfirmResult> {
    return this.confirm((await this.requests.pending(mspId)).filter((p) => p.autoConfirm));
  }

  /**
   * Confirms, with upstream's confirm request, those of `pending` that this
   * device may let in on its own (join-checks.ts), saying so to the server.
   * A confirm the server refuses is reported, unless a fresh read shows the
   * member confirmed now: another device got there first.
   */
  private async confirm(waiting: PendingMember[]): Promise<ConfirmResult> {
    if (waiting.length === 0) {
      return { confirmed: 0, failed: [] };
    }
    // Org keys for organizations created or joined since the last sync.
    await this.syncService.fullSync(false);
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const organizations = await firstValueFrom(this.organizationService.organizations$(userId));
    // Only in organizations where this person is an owner or admin, whatever
    // the server lists: holding an organization's key isn't enough.
    const ownerOrAdmin = (id: string) =>
      organizations.find((o) => o.id === id && (o.isOwner || o.isAdmin));
    const pending = await this.joinChecks.onItsOwn(
      userId,
      waiting.filter((p) => ownerOrAdmin(p.organizationId) != null),
    );
    const result: ConfirmResult = { confirmed: 0, failed: [] };
    for (const p of pending) {
      const organization = ownerOrAdmin(p.organizationId);
      if (organization == null) {
        continue;
      }
      try {
        // Upstream's request, sent as letting them in on its own, which the
        // MSP's activity log says (DESIGN.md, "Key fingerprints").
        const request = await firstValueFrom(
          this.organizationUserService.buildConfirmRequest(
            organization,
            Utils.fromB64ToArray(p.publicKey),
          ),
        );
        try {
          await this.requests.confirmOnItsOwn(organization.id, p.memberId, request);
        } catch (e) {
          // Two devices can confirm the same person at the same moment (the
          // MSP console as it opens and an owner's web vault in the
          // background), and the server refuses the slower one. That's no
          // failure if a fresh read shows them confirmed now; the refusal
          // alone never says so. This device didn't let them in, so it
          // neither says it did nor remembers a seal as used.
          if (await this.requests.isConfirmed(organization.id, p.memberId)) {
            continue;
          }
          throw e;
        }
        result.confirmed++;
        await this.joinChecks.markLetIn(userId, p);
        this.letIn.next({ email: p.email, organizationName: organization.name });
      } catch (e) {
        result.failed.push(`${p.email} in ${organization.name}: ${plainErrorMessage(e)}`);
      }
    }
    if (result.confirmed > 0) {
      this.updated.next();
    }
    return result;
  }

  /**
   * Writes the current version of each template the person can see and share
   * into every client that's behind, and moves duplicate copies (from two
   * devices writing at once) to the client's trash. A template whose item
   * they can't share is skipped and reported. Only clients this device trusts
   * (`KeykeeperJoinChecks.trustedClients`) get copies or lose duplicates,
   * whatever else the server lists.
   */
  private async updateTemplates(mspId: string): Promise<{ wrote: boolean; failures: string[] }> {
    const [msp, state] = await Promise.all([
      this.requests.get(mspId),
      this.requests.getTemplates(mspId),
    ]);
    const outcome = { wrote: false, failures: [] as string[] };
    if (state.templates.length === 0) {
      return outcome;
    }
    const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
    const [items, folders, organizations, trusted] = await Promise.all([
      this.cipherService.getAllDecrypted(userId),
      firstValueFrom(this.collectionService.decryptedCollections$(userId)),
      firstValueFrom(this.organizationService.organizations$(userId)),
      this.joinChecks.trustedClients(userId, mspId, msp.clients),
    ]);
    const rows = templateRows(
      state,
      msp.clients.map(({ id, name }) => ({ id, name })),
      knownItems(items),
    );
    for (const row of rows) {
      const source = items.find((c) => c.id === row.sourceCipherId);
      if (!row.sourceVisible || source == null) {
        continue;
      }
      const problem =
        templateSourceProblem(
          source,
          msp.clients.map((c) => c.id),
        ) ?? templateShareProblem(source, folders, organizations);
      if (problem != null) {
        // Said once a session, like a failed copy.
        if (!this.failed.has(`${row.templateId}:source`)) {
          this.failed.add(`${row.templateId}:source`);
          outcome.failures.push(`${source.name}: ${problem}`);
        }
        continue;
      }
      const revision = source.revisionDate.toISOString();
      const key = (clientId: string) => `${row.templateId}:${clientId}:${revision}`;
      const behind = keyed(trusted, row.behind).filter((c) => !this.failed.has(key(c.id)));
      if (behind.length > 0) {
        const result = await this.sender.send(msp, source, behind, state);
        for (const f of result.failed) {
          this.failed.add(key(f.id));
          outcome.failures.push(`${source.name} in ${f.name}: ${f.error}`);
        }
        outcome.wrote ||= result.sent.length > 0;
      }
    }
    const trustedIds = new Set(trusted.map((c) => c.id));
    const extras = duplicateCopies(state, items, trustedIds);
    if (extras.length > 0) {
      await this.sender.removeCopies(extras, trustedIds);
      outcome.wrote = true;
    }
    return outcome;
  }
}

/** Of these clients, the trusted ones where the person is confirmed, so a copy can be encrypted for them. */
function keyed(trusted: MspDetails["clients"], clients: { id: string; name: string }[]) {
  const confirmed = new Set(trusted.filter((c) => c.you?.status === CONFIRMED).map((c) => c.id));
  return clients.filter((c) => confirmed.has(c.id));
}

/**
 * Copies of the MSP's templates that aren't the recorded copy in their client:
 * the result of two devices writing a copy at the same moment. Only live items
 * in a trusted client with a recorded, live copy of the same template count.
 */
export function duplicateCopies(
  state: MspTemplates,
  items: CipherView[],
  trusted: ReadonlySet<string>,
): string[] {
  const live = new Set(items.filter((c) => !c.isDeleted).map((c) => c.id));
  const extras: string[] = [];
  for (const copy of state.copies) {
    if (!live.has(copy.cipherId) || !trusted.has(copy.organizationId)) {
      continue;
    }
    for (const item of items) {
      if (
        item.id !== copy.cipherId &&
        !item.isDeleted &&
        item.organizationId === copy.organizationId &&
        templateDefinition(item)?.id === copy.templateId &&
        templateDefinition(item)?.from != null
      ) {
        extras.push(item.id);
      }
    }
  }
  return extras;
}
