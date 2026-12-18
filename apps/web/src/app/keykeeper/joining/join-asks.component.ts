import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
} from "@angular/core";

import {
  OrganizationUserApiService,
  OrganizationUserInviteRequest,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { OrganizationUserType } from "@bitwarden/common/admin-console/enums";
import { PermissionsApi } from "@bitwarden/common/admin-console/models/api/permissions.api";
import { Organization } from "@bitwarden/common/admin-console/models/domain/organization";
import { ButtonModule, CalloutModule, ToastService } from "@bitwarden/components";

import { askLine, JoinAsk, KeykeeperJoinAsks } from "./join-asks";
import { KeykeeperJoinSealer } from "./join-sealer.service";

/**
 * Keykeeper: on the Members page, for its owners and admins (an MSP's people
 * who are owners or admins there included), who asked to join without being
 * on the organization's list, with Invite and Dismiss. See join-asks.ts and
 * DESIGN.md, "Only people on the list join (D61)".
 */
@Component({
  selector: "app-keykeeper-join-asks",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule],
  template: `
    @if (asks().length) {
      <bit-callout
        type="info"
        title="Asked to join"
        class="tw-mb-4 tw-block"
        data-testid="members-join-asks"
      >
        <p class="tw-mb-2">
          They tried your install command, but nobody invited them. Invite them to let them in.
        </p>
        <ul class="tw-mb-0 tw-list-none tw-pl-0">
          @for (ask of asks(); track ask.email) {
            <li class="tw-mb-1 tw-flex tw-items-center tw-gap-2" data-testid="members-join-ask">
              <span>{{ line(ask) }}</span>
              <button
                bitButton
                buttonType="primary"
                size="small"
                type="button"
                [disabled]="busy()"
                (click)="invite(ask)"
              >
                Invite
              </button>
              <button
                bitButton
                buttonType="secondary"
                size="small"
                type="button"
                [disabled]="busy()"
                (click)="dismiss(ask)"
              >
                Dismiss
              </button>
            </li>
          }
        </ul>
      </bit-callout>
    }
  `,
})
export class KeykeeperJoinAsksComponent {
  readonly organization = input<Organization | null>(null);
  /** Someone was invited: the page reloads its list. */
  readonly invited = output<void>();

  private readonly apiService = inject(ApiService);
  private readonly organizationUserApiService = inject(OrganizationUserApiService);
  private readonly sealer = inject(KeykeeperJoinSealer);
  private readonly toastService = inject(ToastService);

  private readonly joinAsks = new KeykeeperJoinAsks({
    send: (method, path) => this.apiService.send(method, path, null, true, method === "GET"),
    invite: async (organizationId, email) => {
      const request = new OrganizationUserInviteRequest({
        emails: [email],
        type: OrganizationUserType.User,
        groups: [],
        permissions: new PermissionsApi(),
        collections: [],
        accessSecretsManager: false,
      });
      request.keykeeperSeals = await this.sealer.inviteSeals(organizationId, [email]);
      await this.organizationUserApiService.postOrganizationUserInvite(organizationId, request);
    },
  });

  protected readonly asks = signal<JoinAsk[]>([]);
  protected readonly busy = signal(false);

  constructor() {
    effect(() => {
      const organization = this.organization();
      if (organization != null && (organization.isOwner || organization.isAdmin)) {
        void this.joinAsks.load(organization.id).then((asks) => this.asks.set(asks));
      } else {
        this.asks.set([]);
      }
    });
  }

  protected line(ask: JoinAsk): string {
    return askLine(ask);
  }

  protected async invite(ask: JoinAsk) {
    await this.act(async (organizationId) => {
      await this.joinAsks.invite(organizationId, ask);
      this.toastService.showToast({ variant: "success", message: `Invited ${ask.email}` });
      this.invited.emit();
    }, ask);
  }

  protected async dismiss(ask: JoinAsk) {
    await this.act((organizationId) => this.joinAsks.dismiss(organizationId, ask), ask);
  }

  private async act(work: (organizationId: string) => Promise<void>, ask: JoinAsk) {
    const organization = this.organization();
    if (organization == null) {
      return;
    }
    this.busy.set(true);
    try {
      await work(organization.id);
      this.asks.update((all) => all.filter((a) => a.email !== ask.email));
    } catch (e) {
      this.toastService.showToast({
        variant: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      this.busy.set(false);
    }
  }
}
