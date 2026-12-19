import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";

import { workAccountSentence } from "@bitwarden/common/admin-console/keykeeper/work-account-notice";
import {
  OrganizationInviteService,
  OrgInviteKind,
} from "@bitwarden/common/auth/organization-invite";
import { TypographyModule } from "@bitwarden/components";

/**
 * Keykeeper: on the pages an emailed invitation leads to (signing in, making an
 * account, and setting its master password), before anything is done: that a
 * work account's contents are the company's, for an organization with "Remove
 * individual vault" on, naming its MSP where it has one. The invitation's link
 * says so (`keykeeperWorkAccount`, `keykeeperMspName`); it's only words, so a
 * link someone changed can only leave them out. See DESIGN.md, "Work and
 * personal", "Saying plainly what's the company's".
 */
@Component({
  selector: "auth-keykeeper-work-account-invite",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TypographyModule],
  template: `
    @if (sentence(); as s) {
      <p bitTypography="body2" class="tw-mb-4" data-testid="keykeeper-work-account-invite">
        {{ s }}
      </p>
    }
  `,
})
export class KeykeeperWorkAccountInviteComponent implements OnInit {
  private readonly invites = inject(OrganizationInviteService, { optional: true });
  protected readonly sentence = signal<string | null>(null);

  async ngOnInit() {
    try {
      const invite = await this.invites?.getOrganizationInvite();
      if (invite?.kind === OrgInviteKind.Direct && invite.keykeeperWorkAccount === true) {
        this.sentence.set(workAccountSentence(invite.organizationName, invite.keykeeperMspName));
      }
    } catch {
      // Only words: nothing shows when the invitation can't be read.
    }
  }
}
