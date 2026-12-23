// Keykeeper: the page a cancel email's "That wasn't me: sign that device out"
// opens, `#/recovery-sign-out?t=<token>` (DESIGN.md, "Cancel"). No session is
// needed. Someone holding a session could cancel the person's requests again
// and again; this signs that device out, and cancels what it started, so the
// person can start again. The server can't name the device before the person
// says yes, so the page asks about "the device that canceled your request".
// Refusals are the server's: a device that has proved itself since, an
// account set to Strict, a link that ended.

import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { ActivatedRoute } from "@angular/router";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  keykeeperEmailLinkToken,
  keykeeperSignOutByEmail,
} from "@bitwarden/common/auth/keykeeper/email-links";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { ButtonModule, CalloutModule, TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperEmailLinkRefusal } from "./email-link-refusal";

@Component({
  selector: "app-keykeeper-recovery-sign-out-link",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule, I18nPipe, TypographyModule],
  template: `
    <div data-testid="keykeeper-recovery-sign-out-link">
      @if (token == null) {
        <bit-callout type="warning" [title]="null" data-testid="email-link-incomplete">
          {{ "keykeeperEmailLinkIncomplete" | i18n }}
        </bit-callout>
      } @else if (signedOut(); as sentence) {
        <p bitTypography="body1" data-testid="recovery-sign-out-done">{{ sentence }}</p>
      } @else {
        <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-sign-out-question">
          {{ "keykeeperEmailLinkSignOutQuestion" | i18n }}
        </p>
        <p bitTypography="body1" data-testid="recovery-sign-out-what">
          {{ "keykeeperEmailLinkSignOutWhat" | i18n }}
        </p>
        @if (refusal(); as text) {
          <bit-callout
            type="danger"
            [title]="null"
            class="tw-mb-4"
            data-testid="recovery-sign-out-refused"
          >
            {{ text }}
          </bit-callout>
        }
        @if (!linkEnded()) {
          <button
            type="button"
            bitButton
            block
            buttonType="primary"
            data-testid="recovery-sign-out-confirm"
            [loading]="busy()"
            (click)="signOut()"
          >
            {{ "keykeeperEmailLinkSignItOut" | i18n }}
          </button>
        }
      }
    </div>
  `,
})
export class KeykeeperRecoverySignOutLinkComponent {
  private readonly apiService = inject(ApiService);
  private readonly i18nService = inject(I18nService);

  /** The link's token, or null when the link was cut short: nothing can be sent. */
  protected readonly token = keykeeperEmailLinkToken(
    inject(ActivatedRoute).snapshot.queryParamMap.get("t"),
  );

  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);
  protected readonly linkEnded = signal(false);
  /** "<device> was signed out. Start getting back in again." once it's done. */
  protected readonly signedOut = signal<string | null>(null);

  /** The person said yes: the token goes to the server now, in the body. */
  protected async signOut(): Promise<void> {
    if (this.token == null || this.busy() || this.linkEnded()) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      const device = await keykeeperSignOutByEmail(this.apiService, this.token);
      this.signedOut.set(
        this.i18nService.t(
          "keykeeperEmailLinkSignedOut",
          device ?? this.i18nService.t("keykeeperRecoveryUnknownDevice"),
        ),
      );
    } catch (e) {
      const refusal = keykeeperEmailLinkRefusal(e);
      this.refusal.set(refusal.text);
      this.linkEnded.set(refusal.final);
    } finally {
      this.busy.set(false);
    }
  }
}
