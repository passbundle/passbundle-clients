import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from "@angular/core";
import { ActivatedRoute, Params, Router, RouterLink } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { AcceptFlowService } from "@bitwarden/angular/auth/accept-flow";
import { askAboutInvitation } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationService } from "@bitwarden/common/admin-console/abstractions/organization/organization.service.abstraction";
import { Account, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import {
  DirectOrganizationInvite,
  OrganizationInviteService,
} from "@bitwarden/common/auth/organization-invite";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { ButtonModule, IconModule, ToastService, TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { RouterService } from "../../core/router.service";

@Component({
  templateUrl: "accept-org-direct-invite.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, IconModule, I18nPipe, RouterLink, TypographyModule],
})
export class AcceptOrgDirectInviteComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly i18nService = inject(I18nService);
  private readonly route = inject(ActivatedRoute);
  private readonly acceptFlowService = inject(AcceptFlowService);
  private readonly organizationInviteService = inject(OrganizationInviteService);
  private readonly accountService = inject(AccountService);
  private readonly toastService = inject(ToastService);
  private readonly apiService = inject(ApiService);
  private readonly routerService = inject(RouterService);
  private readonly organizationService = inject(OrganizationService);

  private readonly failedMessage = "inviteAcceptFailed";

  /** Keykeeper: the server didn't say whose invitation it is, so nothing goes on until it does. */
  protected readonly keykeeperNoAnswer = signal(false);
  /** Keykeeper: the invitation ended, and this is who's signed in here. */
  protected readonly keykeeperEndedAs = signal<string | null>(null);

  async ngOnInit() {
    const qParams = await firstValueFrom(this.route.queryParams);
    if ((await this.keykeeperWhose(qParams)) !== "organization") {
      return;
    }
    await this.acceptFlowService.run<DirectOrganizationInvite>(qParams, {
      failedMessage: this.failedMessage,
      parse: (p) => DirectOrganizationInvite.fromUrlParams(p ?? {}),
      authedHandler: (invite) => this.authedHandler(invite),
      unauthedHandler: (invite) => this.unauthedHandler(invite),
      getErrorMessage: (apiError) => this.getErrorMessage(apiError),
      // Clear the stashed invite when accept throws. All server-side accept rejections
      // (expired/revoked/already-accepted/policy violations) are permanent, so retaining
      // the stash would let its policies bleed into the voluntary change-password component.
      onError: () => this.organizationInviteService.clearOrganizationInvite(),
    });
  }

  /**
   * Keykeeper: before the server's operator's invitations had a link of their
   * own, they were sent as an organization's. The server says which this is,
   * from the token it signed, and the operator's goes to its own page. When it
   * doesn't say, the page offers to ask again: going on as an organization's
   * would skip the operator's recovery steps. One that ended goes on, for the
   * sign-up or sign-in page to say so, unless they're signed in: then they stay
   * signed in, and it opens their vault if they're in already or says here
   * that it ended. See DESIGN.md, "An invitation from the server's operator".
   */
  private async keykeeperWhose(
    params: Params,
  ): Promise<"organization" | "operator" | "unknown" | "joined" | "ended"> {
    this.keykeeperNoAnswer.set(false);
    this.keykeeperEndedAs.set(null);
    const token: string | undefined = params.token;
    if (!token) {
      return "organization";
    }
    const answer = await askAboutInvitation(this.apiService, token);
    if (answer.state === "unknown") {
      this.keykeeperNoAnswer.set(true);
      return "unknown";
    }
    if (answer.state === "ended") {
      // The page says to sign in if they've joined, and that opens their
      // vault: coming back here would only say this link can't be used.
      await this.routerService.getAndClearLoginRedirectUrl();
      const account = await firstValueFrom(this.accountService.activeAccount$);
      if (account == null) {
        return "organization";
      }
      await this.organizationInviteService.clearOrganizationInvite();
      if (await this.keykeeperIsInAlready(account, params)) {
        await this.router.navigate(["/"]);
        return "joined";
      }
      // Nothing to accept, so nothing to check their master password for:
      // going on would sign them out first, where the company has a rule for it.
      this.keykeeperEndedAs.set(account.email);
      return "ended";
    }
    if (answer.invitation.kind !== "server") {
      return "organization";
    }
    // The guard kept this address to come back to once they're signed in, to
    // join an organization there isn't.
    await this.routerService.getAndClearLoginRedirectUrl();
    await this.router.navigate(["/accept-invitation"], {
      queryParams: { token },
      replaceUrl: true,
    });
    return "operator";
  }

  /**
   * Keykeeper: whether whoever is signed in here is a member already of the
   * organization their old link is from. Asked only once the server has said
   * the link has nothing left to accept, so a list that's out of date never
   * costs someone an invitation.
   */
  private async keykeeperIsInAlready(account: Account, params: Params): Promise<boolean> {
    if (account.email.toLowerCase() !== params.email?.toLowerCase()) {
      return false;
    }
    const organizations = await firstValueFrom(this.organizationService.organizations$(account.id));
    return organizations.some(({ id, isMember }) => id === params.organizationId && isMember);
  }

  private async authedHandler(invite: DirectOrganizationInvite): Promise<void> {
    const activeUserId = await firstValueFrom(getUserId(this.accountService.activeAccount$));
    const success = await this.organizationInviteService.validateAndAcceptDirectOrgInvite(
      invite,
      activeUserId,
      this.router.url,
    );

    if (!success) {
      return;
    }

    this.toastService.showToast({
      message: invite.initOrganization
        ? this.i18nService.t("inviteInitAcceptedDesc")
        : this.i18nService.t("invitationAcceptedDesc"),
      variant: "success",
      timeout: 10000,
    });

    await this.router.navigate(["/"]);
  }

  private async unauthedHandler(invite: DirectOrganizationInvite): Promise<void> {
    await this.organizationInviteService.setOrganizationInvite(invite);
    await this.navigateInviteAcceptance(invite);
  }

  private getErrorMessage(errorMessage: string | null): string {
    // Handle expired token specifically for org invites by returning the generic
    // failed message rather than the raw API error.
    if (errorMessage === "Expired token.") {
      return this.i18nService.t(this.failedMessage);
    }

    // TODO PM-39080: Translate the description fragment via i18nService.
    // Today the server returns raw English strings (e.g. "Your organization access has been
    // revoked.", "Invalid token.", "Already accepted.") that get interpolated verbatim into
    // `inviteAcceptFailedShort` ("Unable to accept invitation. $DESCRIPTION$"), so non-English
    // users see English fragments and our UX leaks server-API wording.
    //
    // Plan: keep the `inviteAcceptFailedShort` wrapper (it is already localized) and add a
    // server-string -> i18n-key map for the description fragment. Each mapped key is just the
    // reason ("Your organization access has been revoked."), and we interpolate the translated
    // fragment back into `inviteAcceptFailedShort` so every locale still gets
    // "{localized prefix} {localized reason}". The authoritative catalog of server strings
    // lives in the server repo at
    // `src/Core/AdminConsole/OrganizationFeatures/OrganizationUsers/AcceptOrgUserCommand.cs`
    // plus the token errors in `OrgUserInviteTokenable` / `TokenableValidationError`. Fall
    // through to the current raw-passthrough interpolation for unmapped strings so we never
    // drop information when the server adds a new error. The expired-token special case above
    // collapses into the map once it has a mapped key. Same treatment will benefit the other
    // 5 `BaseAcceptComponent` subclasses.
    return errorMessage != null
      ? this.i18nService.t("inviteAcceptFailedShort", errorMessage)
      : this.i18nService.t(this.failedMessage);
  }

  /**
   * In certain scenarios, we want to accelerate the user through the accept org invite process
   * For example, if the user has a BW account already, we want them to be taken to login instead of creation.
   */
  private async navigateInviteAcceptance(invite: DirectOrganizationInvite): Promise<void> {
    // if user exists, send user to login
    if (invite.orgUserHasExistingUser) {
      await this.router.navigate(["/login"], {
        queryParams: { email: invite.email },
      });
      return;
    }

    if (invite.orgSsoIdentifier) {
      // We only send sso org identifier if the org has SSO enabled and the SSO policy required.
      // Will JIT provision the user.
      // Note: If the organization has Admin Recovery enabled, the user will be accepted into the org
      // upon enrollment. The user should not be returned here.
      await this.router.navigate(["/sso"], {
        queryParams: { email: invite.email, identifier: invite.orgSsoIdentifier },
      });
      return;
    }

    // if SSO is disabled OR if sso is enabled but the SSO login required policy is not enabled
    // then send user to create account

    // We don't need users to complete email verification if they are coming directly from an emailed invite.
    // Therefore, we skip /signup and navigate directly to /finish-signup.
    await this.router.navigate(["/finish-signup"], {
      queryParams: {
        email: invite.email,
      },
    });
    return;
  }
}
