// Keykeeper: the page an email's "This wasn't me: cancel it" and "Keep my
// account" open, `#/recovery-cancel?t=<token>` (DESIGN.md, "Notices and
// Cancel", "Cancel", and "After a Cancel, the fix for what it shows"). No
// session is needed. It says what it does first, with one button; only then
// does the token go to the server, in the request's body. The server can't
// say what the request was before it's canceled, so the page says what
// canceling does to either kind. Once canceled, the fix the devices' prompt
// gives for its kind, with a link to sign in and do it (a delete needs none),
// and a key change when that device had already received the vault's key.

import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import {
  keykeeperCancelByEmail,
  keykeeperEmailLinkToken,
} from "@bitwarden/common/auth/keykeeper/email-links";
import {
  KeykeeperAfterCancelAction,
  keykeeperAfterCancelWords,
} from "@bitwarden/common/auth/keykeeper/recovery-waiting";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { ButtonModule, CalloutModule, LinkModule, TypographyModule } from "@bitwarden/components";
import { I18nPipe } from "@bitwarden/ui-common";

import { keykeeperEmailLinkRefusal } from "./email-link-refusal";

/** Where the web vault does each fix, once signed in (the same pages the devices' prompt opens). */
const FIX_ROUTES: Record<KeykeeperAfterCancelAction, string> = {
  "make-code": "/settings/security/getting-back-in",
  "change-password": "/settings/security/password",
  "sign-out-device": "/settings/security/sign-in-history",
};
const CHANGE_KEY_ROUTE = "/settings/security/security-keys";

type Canceled = {
  deleteKept: boolean;
  fix: string | null;
  afterRelease: string | null;
  fixRoute: string | null;
};

@Component({
  selector: "app-keykeeper-recovery-cancel-link",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, CalloutModule, I18nPipe, LinkModule, RouterLink, TypographyModule],
  template: `
    <div data-testid="keykeeper-recovery-cancel-link">
      @if (token == null) {
        <bit-callout type="warning" [title]="null" data-testid="email-link-incomplete">
          {{ "keykeeperEmailLinkIncomplete" | i18n }}
        </bit-callout>
      } @else if (canceled(); as done) {
        <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-cancel-done">
          {{ "keykeeperEmailLinkCanceled" | i18n }}
        </p>
        @if (done.deleteKept) {
          <p bitTypography="body1" data-testid="recovery-cancel-delete-kept">
            {{ "keykeeperEmailLinkCanceledDelete" | i18n }}
          </p>
        }
        @if (done.fix) {
          <p bitTypography="body1" data-testid="recovery-cancel-fix">{{ done.fix }}</p>
        }
        @if (done.afterRelease) {
          <p bitTypography="body1" data-testid="recovery-cancel-after-release">
            {{ done.afterRelease }}
          </p>
        }
        @if (done.fixRoute) {
          <a bitLink [routerLink]="done.fixRoute" data-testid="recovery-cancel-sign-in">{{
            "keykeeperEmailLinkSignInToFix" | i18n
          }}</a>
        }
      } @else {
        <p bitTypography="body1" class="tw-font-semibold" data-testid="recovery-cancel-question">
          {{ "keykeeperEmailLinkCancelQuestion" | i18n }}
        </p>
        <p bitTypography="body1" data-testid="recovery-cancel-what">
          {{ "keykeeperEmailLinkCancelWhat" | i18n }}
        </p>
        @if (refusal(); as text) {
          <bit-callout
            type="danger"
            [title]="null"
            class="tw-mb-4"
            data-testid="recovery-cancel-refused"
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
            data-testid="recovery-cancel-confirm"
            [loading]="busy()"
            (click)="cancel()"
          >
            {{ "keykeeperRecoveryCancelIt" | i18n }}
          </button>
        }
      }
    </div>
  `,
})
export class KeykeeperRecoveryCancelLinkComponent {
  private readonly apiService = inject(ApiService);
  private readonly i18nService = inject(I18nService);

  /** The link's token, or null when the link was cut short: nothing can be sent. */
  protected readonly token = keykeeperEmailLinkToken(
    inject(ActivatedRoute).snapshot.queryParamMap.get("t"),
  );

  protected readonly busy = signal(false);
  protected readonly refusal = signal<string | null>(null);
  protected readonly linkEnded = signal(false);
  protected readonly canceled = signal<Canceled | null>(null);

  /** The person said yes: the token goes to the server now, in the body. */
  protected async cancel(): Promise<void> {
    if (this.token == null || this.busy() || this.linkEnded()) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      const answer = await keykeeperCancelByEmail(this.apiService, this.token);
      const words = keykeeperAfterCancelWords(answer, (key, ...args) =>
        this.i18nService.t(key, ...args),
      );
      const fixRoute =
        words?.fixAction != null
          ? FIX_ROUTES[words.fixAction]
          : words?.afterReleaseSentence != null
            ? CHANGE_KEY_ROUTE
            : null;
      this.canceled.set({
        deleteKept: answer.kind === "delete",
        fix: words?.fixSentence ?? null,
        afterRelease: words?.afterReleaseSentence ?? null,
        fixRoute,
      });
    } catch (e) {
      const refusal = keykeeperEmailLinkRefusal(e);
      this.refusal.set(refusal.text);
      this.linkEnded.set(refusal.final);
    } finally {
      this.busy.set(false);
    }
  }
}
