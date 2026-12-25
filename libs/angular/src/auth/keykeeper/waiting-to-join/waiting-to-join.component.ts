import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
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

import { KeykeeperMspRequests, WaitingToJoin } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getOptionalUserId } from "@bitwarden/common/auth/services/account.service";
import { SyncService } from "@bitwarden/common/platform/sync";
import { CalloutModule } from "@bitwarden/components";

/**
 * Keykeeper: for someone who joined an organization and isn't in it yet, why
 * none of its logins show, and what lets them in: an owner's or admin's web
 * vault or extension the next time it's open, or one of them choosing to.
 * Never how long, since that's up to them. It goes away by itself once they're in, and nothing
 * shows otherwise. See DESIGN.md, "Joining".
 */
@Component({
  selector: "auth-keykeeper-waiting-to-join",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CalloutModule],
  template: `
    @for (organization of waiting(); track organization.organizationId) {
      <bit-callout type="info" class="tw-block" data-testid="waiting-to-join">
        {{ sentence(organization) }}
      </bit-callout>
    }
  `,
})
export class KeykeeperWaitingToJoinComponent implements OnInit {
  /** Where the logins show up: "here", on a page that lists them. */
  readonly where = input("here");

  private readonly requests = new KeykeeperMspRequests(inject(ApiService));
  private readonly accountService = inject(AccountService);
  private readonly organizationService = inject(OrganizationService);
  private readonly syncService = inject(SyncService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly waiting = signal<WaitingToJoin[]>([]);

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
          const answers$ = from(this.requests.waitingToJoin()).pipe(
            expand((waiting) =>
              waiting.length === 0
                ? EMPTY
                : synced$.pipe(switchMap(() => this.requests.waitingToJoin())),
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

  protected sentence(organization: WaitingToJoin): string {
    return waitingToJoinSentence(organization, this.where());
  }
}

export function waitingToJoinSentence(organization: WaitingToJoin, where = "here"): string {
  const { name, automatic, ownersOnly } = organization;
  const who = ownersOnly ? "an owner" : "an owner or admin";
  const joined = `You've joined ${name}${/[.!?]$/.test(name) ? "" : "."}`;
  return `${joined} Its shared logins show up ${where} once ${who} ${
    automatic ? "next opens PassBundle in a browser" : "lets you in"
  }.`;
}
