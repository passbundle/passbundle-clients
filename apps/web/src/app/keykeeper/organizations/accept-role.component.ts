import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from "@angular/core";

import { UnacceptedRole } from "@bitwarden/admin-console/common";
import { ButtonModule, CalloutModule, ToastService } from "@bitwarden/components";

import { KeykeeperMspApiService } from "../msp/msp-api.service";

/**
 * Keykeeper: on the vault page, each role an organization gave this person
 * on a server that sends no email, which joined them without asking, where
 * the organization requires two-step login for it (of its admins, or of
 * everyone). Two-step login for admins doesn't count the role until they
 * accept it here; accepting without a method that counts takes them straight
 * to setting one up. A role they held before the organization
 * required it is revoked until they accept it, and accepting restores it.
 * Nothing shows otherwise. See DESIGN.md, "Two-step login for admins".
 */
@Component({
  selector: "app-keykeeper-accept-role",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule],
  template: `
    @for (role of roles(); track role.organizationId) {
      <bit-callout
        type="info"
        [title]="'Accept your role in ' + role.name"
        class="tw-mb-4 tw-block"
        data-testid="accept-role"
      >
        <p class="tw-mb-2">
          @if (role.revoked) {
            {{ role.name }} made you {{ roleWords(role) }}, and your access there is on hold until
            you accept the role. Accepting gives it back. If the role requires two-step login and
            you haven't set it up, accepting takes you to setting it up, and your extension and apps
            sign out until you have.
          } @else {
            {{ role.name }} made you {{ roleWords(role) }}, which requires two-step login. Accept
            the role to take it on. If you haven't set up two-step login, accepting takes you to
            setting it up, and your extension and apps sign out until you have.
          }
        </p>
        <button
          bitButton
          buttonType="primary"
          type="button"
          [disabled]="busy()"
          (click)="accept(role)"
        >
          Accept the role
        </button>
      </bit-callout>
    }
  `,
})
export class KeykeeperAcceptRoleComponent implements OnInit {
  private readonly api = inject(KeykeeperMspApiService);
  private readonly toastService = inject(ToastService);

  protected readonly roles = signal<UnacceptedRole[]>([]);
  protected readonly busy = signal(false);

  async ngOnInit() {
    this.roles.set(await this.api.unacceptedRoles());
  }

  protected roleWords(role: UnacceptedRole): string {
    switch (role.role) {
      case "owner":
        return "an owner";
      case "admin":
        return "an admin";
      // Keykeeper: where the organization requires it of everyone (DESIGN.md,
      // "Two-step login for everyone").
      case "member":
        return "a member";
      default:
        return "a custom role";
    }
  }

  protected async accept(role: UnacceptedRole) {
    this.busy.set(true);
    try {
      await this.api.acceptRole(role);
      this.roles.update((all) => all.filter((r) => r.organizationId !== role.organizationId));
      this.toastService.showToast({
        variant: "success",
        message: `Accepted your role in ${role.name}`,
      });
    } finally {
      this.busy.set(false);
    }
  }
}
