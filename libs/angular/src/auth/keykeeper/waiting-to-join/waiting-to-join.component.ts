import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  EMPTY,
  combineLatest,
  distinctUntilChanged,
  expand,
  from,
  map,
  of,
  skip,
  switchMap,
  take,
} from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import { periodAfter } from "@bitwarden/common/platform/keykeeper/period-after";
import { SyncService } from "@bitwarden/common/platform/sync";
import { CalloutModule } from "@bitwarden/components";

/**
 * An organization the person joined and isn't in yet: whether an owner's or
 * admin's app lets them in on its own, or someone has to, and whether only an
 * owner can. Or the one whose invitation they made their account from and
 * haven't accepted (`invited`), having closed the tab first.
 */
export type WaitingToJoin = {
  organizationId: string;
  name: string;
  automatic: boolean;
  ownersOnly: boolean;
  invited: boolean;
};

/**
 * Keykeeper: for someone who joined an organization and isn't in it yet, why
 * none of its logins show, and what lets them in: an owner's or admin's web
 * vault or extension the next time it's open, or one of them choosing to.
 * Never how long, since that's up to them. Someone whose invitation still
 * waits reads how to join instead. It goes away by itself once they're in, and
 * nothing shows otherwise. See DESIGN.md, "Joining".
 */
@Component({
  selector: "auth-keykeeper-waiting-to-join",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CalloutModule],
  template: `
    @for (organization of waiting(); track organization.organizationId) {
      <bit-callout type="info" class="tw-mb-4 tw-block" data-testid="waiting-to-join">
        {{ sentence(organization) }}
      </bit-callout>
    }
  `,
})
export class KeykeeperWaitingToJoinComponent implements OnInit {
  /** Where the logins show up: "here", on a page that lists them. */
  readonly where = input("here");

  private readonly apiService = inject(ApiService);
  private readonly accountService = inject(AccountService);
  private readonly organizationService = inject(OrganizationService);
  private readonly syncService = inject(SyncService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly waiting = signal<WaitingToJoin[] | null>(null);

  /** Whether it has something to say; null until the server has answered. */
  readonly showing = computed(() => {
    const waiting = this.waiting();
    return waiting == null ? null : waiting.length > 0;
  });

  ngOnInit() {
    this.accountService.activeAccount$
      .pipe(
        getOptionalUserId,
        distinctUntilChanged(),
        switchMap((userId) => {
          if (userId == null) {
            return of([]);
          }
          // Asked again after each sync for as long as something is waiting:
          // being let in brings one.
          const synced$ = this.syncService.lastSync$(userId).pipe(skip(1), take(1));
          const answers$ = from(this.ask()).pipe(
            expand((waiting) =>
              waiting.length === 0 ? EMPTY : synced$.pipe(switchMap(() => this.ask())),
            ),
          );
          // And whatever the server last said, never one they're in already.
          return combineLatest([answers$, this.organizationService.organizations$(userId)]).pipe(
            map(([waiting, organizations]) =>
              waiting.filter((w) => !organizations.some((o) => o.id === w.organizationId)),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((waiting) => this.waiting.set(waiting));
  }

  /** None from a server that doesn't say, or one that can't be reached. */
  private async ask(): Promise<WaitingToJoin[]> {
    try {
      const path = "/keykeeper/organizations/waiting-to-join";
      const answer = await this.apiService.send("GET", path, null, true, true);
      return answer?.data ?? [];
    } catch {
      return [];
    }
  }

  protected sentence(organization: WaitingToJoin): string {
    return waitingToJoinSentence(organization, this.where());
  }
}

export function waitingToJoinSentence(organization: WaitingToJoin, where = "here"): string {
  const { name, automatic, ownersOnly, invited } = organization;
  if (invited) {
    return `${name} invited you. To join, open the link in its invitation email. If the link has ended, ask an owner or admin to send it again.`;
  }
  const who = ownersOnly ? "an owner" : "an owner or admin";
  const joined = `You've joined ${name}${periodAfter(name)}`;
  return `${joined} Its shared logins show up ${where} once ${who} ${
    automatic ? "next opens PassBundle in a browser" : "lets you in"
  }.`;
}
