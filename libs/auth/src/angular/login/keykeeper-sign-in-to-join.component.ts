// Keykeeper: on the sign-in page, for someone who opened an organization's
// invitation, why they sign in when it has rules for master passwords. Someone
// already signed in is signed out there first, so that signing in checks
// theirs, and read nothing about why (DESIGN.md, "Joining").

import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { from } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { PolicyType } from "@bitwarden/common/admin-console/enums";
import {
  OrganizationInviteService,
  OrgInviteKind,
} from "@bitwarden/common/auth/organization-invite";
// This import has been flagged as unallowed for this class. It may be involved in a circular dependency loop.
// eslint-disable-next-line no-restricted-imports
import { CalloutModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { askAboutInvitation } from "../registration/keykeeper-invitation";

@Component({
  selector: "auth-keykeeper-sign-in-to-join",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [I18nPipe, CalloutModule],
  template: `
    @if (organization(); as name) {
      <bit-callout type="info" [title]="null" data-testid="keykeeper-sign-in-to-join">
        {{ "keykeeperSignInToJoin" | i18n: name }}
      </bit-callout>
    }
  `,
})
export class KeykeeperSignInToJoinComponent {
  private readonly apiService = inject(ApiService);
  private readonly organizationInviteService = inject(OrganizationInviteService);

  /** The email on the sign-in page. */
  readonly email = input<string | null | undefined>("");

  private readonly invitation = toSignal(from(this.waiting().catch((): null => null)), {
    initialValue: null,
  });

  /** The organization to join, until the email typed is someone else's. */
  protected readonly organization = computed(() => {
    const invitation = this.invitation();
    const typed = this.email()?.trim().toLowerCase() ?? "";
    return invitation?.email.toLowerCase().startsWith(typed) ? invitation.from : null;
  });

  /**
   * What the server says of the invitation kept here, when it still waits and
   * its organization has rules for master passwords. The name is the server's,
   * never the link's.
   */
  private async waiting(): Promise<{ from: string; email: string } | null> {
    const invite = await this.organizationInviteService.getOrganizationInvite();
    if (invite?.kind !== OrgInviteKind.Direct) {
      return null;
    }
    const policies = await this.organizationInviteService.getOrgPoliciesForInvite(invite);
    if (!policies?.some(({ type, enabled }) => type === PolicyType.MasterPassword && enabled)) {
      return null;
    }
    const answer = await askAboutInvitation(this.apiService, invite.token);
    return answer.state === "waiting" && answer.invitation.kind === "organization"
      ? answer.invitation
      : null;
  }
}
