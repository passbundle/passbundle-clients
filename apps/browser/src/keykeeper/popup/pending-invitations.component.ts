import { ChangeDetectionStrategy, Component, Injector, OnInit, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

import {
  KeykeeperPendingInvitations,
  PendingInvitation,
  invitationLine,
} from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { Utils } from "@bitwarden/common/platform/misc/utils";
import { SyncService } from "@bitwarden/common/platform/sync";
import { ButtonModule, CalloutModule, ToastService } from "@bitwarden/components";
import { KeyService } from "@bitwarden/key-management";
// eslint-disable-next-line no-restricted-imports
import { EncryptService } from "@bitwarden/legacy-crypto";

/**
 * Keykeeper: in the popup's vault, "<organization> invited you" with Join,
 * for each invitation waiting for this account's email, every time the vault
 * opens, until they join or an admin takes it back: the web vault's, with the
 * same words and rules (pending-invitations.ts in
 * @bitwarden/admin-console/common). Not now hides it from the vault only.
 * See DESIGN.md, "An invitation follows the email (D61)".
 */
@Component({
  selector: "app-keykeeper-pending-invitations",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule],
  template: `
    @for (invitation of shown(); track invitation.memberId) {
      <bit-callout type="info" class="tw-mb-3 tw-block" data-testid="pending-invitation">
        <p class="tw-mb-2">{{ line(invitation) }}</p>
        <div class="tw-flex tw-gap-2">
          @if (verified()) {
            <button
              bitButton
              buttonType="primary"
              size="small"
              type="button"
              [disabled]="busy()"
              (click)="join(invitation)"
            >
              Join {{ invitation.organizationName }}
            </button>
          }
          <button
            bitButton
            buttonType="secondary"
            size="small"
            type="button"
            (click)="notNow(invitation)"
          >
            Not now
          </button>
        </div>
      </bit-callout>
    }
  `,
})
export class KeykeeperPendingInvitationsComponent implements OnInit {
  private readonly apiService = inject(ApiService);
  private readonly accountService = inject(AccountService);
  // The keys only when someone joins, so the vault page needs nothing more to open.
  private readonly injector = inject(Injector);
  private readonly syncService = inject(SyncService);
  private readonly toastService = inject(ToastService);

  private readonly pending = new KeykeeperPendingInvitations({
    send: (method, path, body) => this.apiService.send(method, path, body, true, method === "GET"),
    recoveryKey: async (publicKey) => {
      const userId = await firstValueFrom(this.accountService.activeAccount$.pipe(getUserId));
      const userKey = await firstValueFrom(this.injector.get(KeyService).userKey$(userId));
      if (userKey == null) {
        throw new Error("Unlock to join.");
      }
      const wrapped = await this.injector.get(EncryptService).encapsulateKeyUnsigned(
        userKey,
        Utils.fromB64ToArray(publicKey),
      );
      return wrapped.encryptedString;
    },
    sync: async () => {
      await this.syncService.fullSync(true);
    },
  });

  protected readonly shown = signal<PendingInvitation[]>([]);
  protected readonly verified = signal(false);
  protected readonly busy = signal(false);

  async ngOnInit() {
    const loaded = await this.pending.load();
    this.verified.set(loaded.verified);
    this.shown.set(loaded.invitations);
  }

  protected line(invitation: PendingInvitation): string {
    return invitationLine(invitation, this.verified());
  }

  protected notNow(invitation: PendingInvitation) {
    this.shown.update((all) => all.filter((i) => i.memberId !== invitation.memberId));
  }

  protected async join(invitation: PendingInvitation) {
    this.busy.set(true);
    try {
      await this.pending.join(invitation);
      this.notNow(invitation);
      this.toastService.showToast({
        variant: "success",
        message: `You joined ${invitation.organizationName}. An admin's device lets you in shortly.`,
      });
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
