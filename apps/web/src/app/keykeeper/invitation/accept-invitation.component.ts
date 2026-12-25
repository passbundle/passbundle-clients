import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { firstValueFrom } from "rxjs";

import { askAboutInvitation, KeykeeperInvitation, operatorInvite } from "@bitwarden/auth/angular";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { OrganizationInviteService } from "@bitwarden/common/auth/organization-invite";
import { ButtonModule, TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

type State =
  | { kind: "loading" }
  | { kind: "ended" }
  | { kind: "unreachable" }
  | { kind: "someoneElse"; signedInAs: string; invited: string };

/**
 * Keykeeper: the page the server's operator's invitation opens (DESIGN.md, "An
 * invitation from the server's operator"). It asks the server what the link's
 * token is, and goes on to the end of signing up, or to signing in where the
 * address has an account or the server takes only single sign-on. Nothing in
 * the link but the token is read.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, I18nPipe, RouterLink, TypographyModule],
  template: `
    <main class="tw-mx-auto tw-mt-12 tw-max-w-lg tw-px-4" data-testid="accept-invitation">
      @switch (state().kind) {
        @case ("loading") {
          <p bitTypography="body1">Checking your invitation…</p>
        }
        @case ("ended") {
          <h1 bitTypography="h2">{{ "keykeeperInvitationEndedTitle" | i18n }}</h1>
          <p bitTypography="body1" data-testid="accept-invitation-ended">
            {{ "keykeeperInvitationEnded" | i18n }}
          </p>
          <a bitButton buttonType="secondary" routerLink="/login">Sign in</a>
        }
        @case ("unreachable") {
          <h1 bitTypography="h2">{{ "keykeeperYourInvitation" | i18n }}</h1>
          <p bitTypography="body1" data-testid="accept-invitation-unreachable">
            {{ "keykeeperNoAnswer" | i18n }}
          </p>
          <button bitButton buttonType="primary" type="button" (click)="open()">
            {{ "keykeeperRecoveryCodeTryAgain" | i18n }}
          </button>
        }
        @case ("someoneElse") {
          <h1 bitTypography="h2">{{ "keykeeperYourInvitation" | i18n }}</h1>
          <p bitTypography="body1" data-testid="accept-invitation-someone-else">
            You're signed in here as {{ someoneElse()?.signedInAs }}, and this invitation is for
            {{ someoneElse()?.invited }}. Log out, then open the link in the email again.
          </p>
          <a bitButton buttonType="secondary" routerLink="/vault">Go to the vault</a>
        }
      }
    </main>
  `,
})
export class KeykeeperAcceptInvitationComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly accounts = inject(AccountService);
  private readonly invites = inject(OrganizationInviteService);

  protected readonly state = signal<State>({ kind: "loading" });

  protected someoneElse() {
    const state = this.state();
    return state.kind === "someoneElse" ? state : null;
  }

  async ngOnInit() {
    await this.open();
  }

  protected async open(): Promise<void> {
    this.state.set({ kind: "loading" });
    const token: string | undefined = (await firstValueFrom(this.route.queryParams)).token;
    const answer = token
      ? await askAboutInvitation(this.api, token)
      : ({ state: "ended" } as const);
    if (answer.state === "unknown") {
      this.state.set({ kind: "unreachable" });
      return;
    }
    // An organization's invitation has its own link.
    if (answer.state === "ended" || answer.invitation.kind !== "server" || token == null) {
      this.state.set({ kind: "ended" });
      return;
    }
    await this.goOn(answer.invitation, token);
  }

  private async goOn(invitation: KeykeeperInvitation, token: string): Promise<void> {
    const { email } = invitation;
    if ((await firstValueFrom(this.auth.activeAccountStatus$)) !== AuthenticationStatus.LoggedOut) {
      const signedInAs = (await firstValueFrom(this.accounts.activeAccount$))?.email ?? "";
      if (signedInAs.trim().toLowerCase() === email.trim().toLowerCase()) {
        await this.router.navigate(["/vault"], { replaceUrl: true });
      } else {
        this.state.set({ kind: "someoneElse", signedInAs, invited: email });
      }
      return;
    }
    if (invitation.hasAccount) {
      await this.router.navigate(["/login"], { queryParams: { email }, replaceUrl: true });
      return;
    }
    if (invitation.signInWith != null) {
      await this.router.navigate(["/sso"], {
        queryParams: { email, identifier: invitation.signInWith },
        replaceUrl: true,
      });
      return;
    }
    // The end of signing up takes the invitation from here, as an
    // organization's, and keeps it through a reload.
    await this.invites.setOrganizationInvite(operatorInvite(invitation, token));
    await this.router.navigate(["/finish-signup"], { queryParams: { email }, replaceUrl: true });
  }
}
